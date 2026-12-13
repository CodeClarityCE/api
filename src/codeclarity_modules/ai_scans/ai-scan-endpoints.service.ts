import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { EntityManager, IsNull, Repository } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { OrganizationLoggerService } from "src/base_modules/organizations/log/organizationLogger.service";
import { ActionType } from "src/base_modules/organizations/log/orgAuditLog.types";
import {
  isMemberRoleLessThan,
  MemberRole,
} from "src/base_modules/organizations/memberships/orgMembership.types";
import {
  loadSecretsCipher,
  type SecretsCipher,
} from "src/base_modules/secrets/secrets-cipher";
import { MembershipsRepository } from "src/base_modules/shared/repositories";
import { CodeClarityLogger } from "src/services/logger.service";
import { EntityNotFound, NotAuthorized } from "src/types/error.types";
import { ownValue } from "src/utils/own-value";

import {
  type AiScanConsentText,
  CONSENT_TEXT_HASH,
  CONSENT_TEXT_VERSION,
  consentText,
} from "./ai-scan-consent";
import { AiScanEndpoint } from "./ai-scan-endpoint.entity";
import {
  type AiScanConsentBody,
  AiScanConsentState,
  type AiScanConsentView,
  AiScanEndpointCreateBody,
  AiScanEndpointPreflight,
  AiScanEndpointStatus,
  AiScanEndpointTestResult,
  AiScanEndpointUpdateBody,
  AiScanEndpointVerifyBody,
  AiScanEndpointView,
  ANTHROPIC_BASE_URL,
  ANTHROPIC_DEFAULT_MODEL,
  ANTHROPIC_PRICES,
  AnthropicPrices,
  DEFAULT_MAX_CONCURRENT_SCANS,
  isHosted,
  isMeasured,
  MIN_CONTEXT_LENGTH,
  type PriceTable,
} from "./ai-scan-endpoint.types";
import { AiScanEndpointConsent } from "./ai-scan-endpoint-consent.entity";
import {
  CONSENT_WITHDRAWN,
  consentState,
  consentView,
  latestConsents,
} from "./ai-scan-endpoint-consents";
import {
  isAddressAllowed,
  preflightAnthropic,
  preflightOllama,
} from "./ai-scan-endpoint-preflight";
import {
  AiScanConsentOutdated,
  AiScanEndpointAddressNotAllowed,
  AiScanEndpointConsentMissing,
  AiScanEndpointIncomplete,
  AiScanEndpointKeyRequired,
  AiScanPriceTableRequired,
  AiScanSecretsUnavailable,
} from "./ai-scans.errors";
import { AiScansService } from "./ai-scans.service";

const ENDPOINT_REMOVED = "Endpoint no longer available.";

// Changing one of these means the stored check no longer applies.
const CHECKED_FIELDS = ["kind", "model", "base_url", "context_length"] as const;

// Changing one of these on a hosted endpoint changes where code goes, so needs consent again.
const CONSENTED_FIELDS = ["kind", "model", "base_url"] as const;

// A kept key must not follow a hosted endpoint to a new base URL.
function assertKeyStaysWithUrl(
  endpoint: AiScanEndpoint,
  changed: string[],
  keyChanged: boolean,
): void {
  if (isHosted(endpoint) && changed.includes("base_url") && !keyChanged) {
    throw new AiScanEndpointKeyRequired();
  }
}

// Refuses a consent that is absent, unticked or for an older text.
function checkConsent(consent: AiScanConsentBody | undefined): void {
  if (consent?.authorized !== true) throw new AiScanEndpointConsentMissing();
  if (consent.text_version !== CONSENT_TEXT_VERSION) {
    throw new AiScanConsentOutdated();
  }
}

/** The context a key is sealed for: its endpoint row, as the service opens it. */
function endpointKeyContext(id: string): string {
  return `ai_scan_endpoint.key:${id}`;
}

function cipher(): SecretsCipher {
  try {
    return loadSecretsCipher();
  } catch (err) {
    throw new AiScanSecretsUnavailable(err);
  }
}

// Seals the key into the row; only its last 4 characters stay readable.
function sealKey(e: AiScanEndpoint, key: string): void {
  const sealed = cipher().encrypt(key, endpointKeyContext(e.id));
  e.key_ciphertext = sealed.ciphertext;
  e.key_nonce = sealed.nonce;
  e.key_id = sealed.keyId;
  e.key_last4 = key.slice(-4);
}

function storedKey(e: AiScanEndpoint): string {
  if (!e.key_ciphertext || !e.key_nonce || !e.key_id) {
    throw new AiScanEndpointIncomplete();
  }
  try {
    return cipher().decrypt(
      { ciphertext: e.key_ciphertext, nonce: e.key_nonce, keyId: e.key_id },
      endpointKeyContext(e.id),
    );
  } catch (err) {
    if (err instanceof AiScanSecretsUnavailable) throw err;
    throw new AiScanSecretsUnavailable(err);
  }
}

// The price table a model runs with: the one given, else the shipped one.
function pricesFor(model: string, given?: PriceTable | null): PriceTable {
  const table = given ?? ownValue(ANTHROPIC_PRICES, model);
  if (!table) throw new AiScanPriceTableRequired();
  return { ...table };
}

@Injectable()
export class AiScanEndpointsService {
  private readonly logger = CodeClarityLogger.forService("AiScanEndpoints");

  constructor(
    private readonly membershipsRepository: MembershipsRepository,
    private readonly auditLog: OrganizationLoggerService,
    private readonly aiScans: AiScansService,
    @InjectRepository(AiScanEndpoint, "codeclarity")
    private readonly endpoints: Repository<AiScanEndpoint>,
    @InjectRepository(AiScanEndpointConsent, "codeclarity")
    private readonly consents: Repository<AiScanEndpointConsent>,
  ) {}

  private async role(
    orgId: string,
    user: AuthenticatedUser,
    needed: MemberRole,
  ): Promise<MemberRole> {
    // Endpoints are managed and read by people only.
    if (user.organizationToken) throw new NotAuthorized();
    let role: MemberRole;
    try {
      role = (
        await this.membershipsRepository.getMembershipRole(orgId, user.userId)
      ).role;
    } catch (err) {
      if (err instanceof EntityNotFound) throw new NotAuthorized();
      throw err;
    }
    if (isMemberRoleLessThan(role, needed)) throw new NotAuthorized();
    return role;
  }

  private async find(orgId: string, id: string): Promise<AiScanEndpoint> {
    const endpoint = await this.endpoints.findOneBy({
      id,
      organization: { id: orgId },
      removed: false,
    });
    if (!endpoint) throw new EntityNotFound();
    return endpoint;
  }

  private static view(
    e: AiScanEndpoint,
    role: MemberRole,
    consent: AiScanEndpointConsent | undefined,
  ): AiScanEndpointView {
    const view: AiScanEndpointView = {
      id: e.id,
      name: e.name,
      kind: e.kind,
      model: e.model,
      measured: isMeasured(e.kind, e.model),
    };
    if (!isMemberRoleLessThan(role, MemberRole.MODERATOR)) {
      Object.assign(view, {
        status: e.status,
        status_error: e.status_error,
        checked_at: e.checked_at,
        // The start dialog says where code goes.
        base_url: e.base_url,
      });
      if (isHosted(e)) {
        Object.assign(view, {
          consent_state: consentState(e, consent),
          consent: consent ? consentView(consent) : null,
        });
      }
    }
    if (!isMemberRoleLessThan(role, MemberRole.ADMIN)) {
      Object.assign(view, {
        context_length: e.context_length,
        max_concurrent_scans: e.max_concurrent_scans,
        created_on: e.created_on,
      });
      if (isHosted(e)) {
        Object.assign(view, {
          api_key_last4: e.key_last4,
          price_table: e.price_table,
          max_cost_per_scan_usd: e.max_cost_per_scan_usd,
        });
      }
    }
    return view;
  }

  private static async assertAddressAllowed(baseUrl: string): Promise<void> {
    if (!(await isAddressAllowed(baseUrl))) {
      throw new AiScanEndpointAddressNotAllowed();
    }
  }

  /** The organization's endpoints, with the fields the caller's role may see. */
  async list(
    orgId: string,
    user: AuthenticatedUser,
  ): Promise<AiScanEndpointView[]> {
    const role = await this.role(orgId, user, MemberRole.USER);
    const rows = await this.endpoints.find({
      where: { organization: { id: orgId }, removed: false },
      order: { name: "ASC", created_on: "ASC" },
    });
    const consents = await latestConsents(
      this.consents,
      rows.filter((e) => isHosted(e)).map((e) => e.id),
    );
    return rows.map((e) =>
      AiScanEndpointsService.view(e, role, consents.get(e.id)),
    );
  }

  async create(
    orgId: string,
    body: AiScanEndpointCreateBody,
    user: AuthenticatedUser,
  ): Promise<string> {
    await this.role(orgId, user, MemberRole.ADMIN);
    const hosted = isHosted(body);
    const model = body.model ?? ANTHROPIC_DEFAULT_MODEL;
    const baseUrl = body.base_url ?? ANTHROPIC_BASE_URL;
    await AiScanEndpointsService.assertAddressAllowed(baseUrl);
    const endpoint = this.endpoints.create({
      id: randomUUID(),
      organization: { id: orgId },
      name: body.name,
      kind: body.kind,
      model,
      base_url: baseUrl,
      context_length: hosted
        ? null
        : (body.context_length ?? MIN_CONTEXT_LENGTH),
      max_concurrent_scans:
        body.max_concurrent_scans ?? DEFAULT_MAX_CONCURRENT_SCANS[body.kind],
      price_table: hosted ? pricesFor(model, body.price_table) : null,
      max_cost_per_scan_usd: hosted
        ? (body.max_cost_per_scan_usd ?? null)
        : null,
      status: AiScanEndpointStatus.UNCHECKED,
      created_on: new Date(),
    });
    if (hosted) {
      if (!body.api_key || body.max_cost_per_scan_usd === undefined) {
        throw new AiScanEndpointIncomplete();
      }
      checkConsent(body.consent);
      sealKey(endpoint, body.api_key);
    }
    const saved = await this.endpoints.manager.transaction(async (tx) => {
      const row = await tx.save(endpoint);
      if (hosted) await this.recordConsent(tx, row, user);
      return row;
    });
    await this.auditLog.addAuditLog(
      ActionType.AiScanEndpointCreated,
      `The User added the ${body.kind} AI scan endpoint ${body.name} (model ${model}).`,
      orgId,
      user.userId,
    );
    if (hosted) await this.auditConsentGiven(orgId, saved, user);
    await this.check(orgId, saved);
    return saved.id;
  }

  async update(
    orgId: string,
    id: string,
    body: AiScanEndpointUpdateBody,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.role(orgId, user, MemberRole.ADMIN);
    const endpoint = await this.find(orgId, id);
    if (body.base_url !== undefined && body.base_url !== endpoint.base_url) {
      await AiScanEndpointsService.assertAddressAllowed(body.base_url);
    }
    const changed: string[] = [];
    for (const field of [
      "name",
      ...CHECKED_FIELDS,
      "max_concurrent_scans",
      "max_cost_per_scan_usd",
    ] as const) {
      const value = body[field];
      if (value === undefined || value === endpoint[field]) continue;
      Object.assign(endpoint, { [field]: value });
      changed.push(field);
    }
    if (isHosted(endpoint)) {
      // A new model without a given table takes its shipped prices.
      const prices =
        body.price_table ??
        (changed.includes("model") || !endpoint.price_table
          ? pricesFor(endpoint.model)
          : endpoint.price_table);
      if (JSON.stringify(prices) !== JSON.stringify(endpoint.price_table)) {
        endpoint.price_table = { ...prices };
        changed.push("price_table");
      }
      endpoint.context_length = null;
    } else if (changed.includes("kind")) {
      // Back to Ollama: nothing of the hosted settings is kept.
      Object.assign(endpoint, {
        price_table: null,
        max_cost_per_scan_usd: null,
        key_ciphertext: null,
        key_nonce: null,
        key_id: null,
        key_last4: null,
        context_length: endpoint.context_length ?? MIN_CONTEXT_LENGTH,
      });
    }
    const keyChanged = body.api_key !== undefined && isHosted(endpoint);
    assertKeyStaysWithUrl(endpoint, changed, keyChanged);
    if (keyChanged) sealKey(endpoint, body.api_key!);
    if (
      isHosted(endpoint) &&
      (!endpoint.key_ciphertext || endpoint.max_cost_per_scan_usd === null)
    ) {
      throw new AiScanEndpointIncomplete();
    }
    const needsConsent =
      isHosted(endpoint) && CONSENTED_FIELDS.some((f) => changed.includes(f));
    if (needsConsent) checkConsent(body.consent);
    if (changed.length === 0 && !keyChanged) return;
    const recheck =
      keyChanged || CHECKED_FIELDS.some((f) => changed.includes(f));
    if (recheck) {
      endpoint.status = AiScanEndpointStatus.UNCHECKED;
      endpoint.status_error = null;
      endpoint.checked_at = null;
    }
    await this.endpoints.manager.transaction(async (tx) => {
      await tx.save(endpoint);
      if (needsConsent) await this.recordConsent(tx, endpoint, user);
    });
    if (changed.length > 0) {
      await this.auditLog.addAuditLog(
        ActionType.AiScanEndpointUpdated,
        `The User changed ${changed.join(", ")} of the AI scan endpoint ${endpoint.name}.`,
        orgId,
        user.userId,
      );
    }
    if (keyChanged) {
      await this.auditLog.addAuditLog(
        ActionType.AiScanEndpointKeyChanged,
        `The User replaced the API key of the AI scan endpoint ${endpoint.name}.`,
        orgId,
        user.userId,
      );
    }
    if (needsConsent) await this.auditConsentGiven(orgId, endpoint, user);
    if (recheck) await this.check(orgId, endpoint);
  }

  // Runs the preflight on a saved endpoint and stores ok or failing; unchecked if it cannot run.
  private async check(orgId: string, e: AiScanEndpoint): Promise<void> {
    let result: AiScanEndpointPreflight;
    try {
      result = await this.preflight(e);
    } catch (error) {
      this.logger.warn("Could not check the AI scan endpoint", {
        organizationId: orgId,
        endpointId: e.id,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    await this.storeResult(e.id, result);
  }

  private async storeResult(
    id: string,
    result: AiScanEndpointPreflight,
  ): Promise<Date> {
    const checkedAt = new Date();
    await this.endpoints.update(id, {
      status: result.ok
        ? AiScanEndpointStatus.OK
        : AiScanEndpointStatus.FAILING,
      status_error: result.error?.slice(0, 500) ?? null,
      checked_at: checkedAt,
    });
    return checkedAt;
  }

  // Writes a consent to where the endpoint now sends code, under the current text.
  private async recordConsent(
    tx: EntityManager,
    e: AiScanEndpoint,
    user: AuthenticatedUser,
  ): Promise<string> {
    const row = await tx.save(
      tx.create(AiScanEndpointConsent, {
        endpoint: { id: e.id },
        given_by: { id: user.userId },
        given_on: new Date(),
        provider: e.kind,
        model: e.model,
        base_url: e.base_url,
        text_version: CONSENT_TEXT_VERSION,
        text_hash: CONSENT_TEXT_HASH,
        withdrawn_on: null,
      }),
    );
    return row.id;
  }

  private async auditConsentGiven(
    orgId: string,
    e: AiScanEndpoint,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.auditLog.addAuditLog(
      ActionType.AiScanConsentGiven,
      `The User consented to sending source code to Anthropic (model ${e.model} at ${e.base_url}) through the AI scan endpoint ${e.name}, consent text version ${CONSENT_TEXT_VERSION}.`,
      orgId,
      user.userId,
    );
  }

  /** Removes the endpoint and stops its active scans. */
  async remove(
    orgId: string,
    id: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.role(orgId, user, MemberRole.ADMIN);
    const endpoint = await this.find(orgId, id);
    await this.endpoints.update(id, { removed: true });
    // Deleting an endpoint also ends its consent.
    await this.endConsents(id, user);
    await this.auditLog.addAuditLog(
      ActionType.AiScanEndpointDeleted,
      `The User deleted the ${endpoint.kind} AI scan endpoint ${endpoint.name}.`,
      orgId,
      user.userId,
    );
    await this.aiScans.stopEndpointScans(orgId, id, ENDPOINT_REMOVED, user);
  }

  /** Runs the preflight on unsaved values. */
  async verify(
    orgId: string,
    body: AiScanEndpointVerifyBody,
    user: AuthenticatedUser,
  ): Promise<AiScanEndpointPreflight> {
    await this.role(orgId, user, MemberRole.ADMIN);
    if (!isHosted(body)) {
      return preflightOllama({
        base_url: body.base_url!,
        model: body.model!,
        context_length: body.context_length ?? null,
      });
    }
    const baseUrl = body.base_url ?? ANTHROPIC_BASE_URL;
    let key = body.api_key;
    if (key === undefined) {
      // The stored key only goes to the base URL it was saved with.
      const saved = await this.find(orgId, body.endpoint_id!);
      if (saved.base_url !== baseUrl) throw new AiScanEndpointKeyRequired();
      key = storedKey(saved);
    }
    return preflightAnthropic({
      base_url: baseUrl,
      model: body.model ?? ANTHROPIC_DEFAULT_MODEL,
      api_key: key,
    });
  }

  /** The consent screen's text for the model and base URL on the form. */
  async consentText(
    orgId: string,
    model: string | undefined,
    baseUrl: string | undefined,
    user: AuthenticatedUser,
  ): Promise<AiScanConsentText> {
    await this.role(orgId, user, MemberRole.ADMIN);
    return consentText(
      model ?? ANTHROPIC_DEFAULT_MODEL,
      baseUrl ?? ANTHROPIC_BASE_URL,
    );
  }

  /** Every consent given for the endpoint, newest first. */
  async consentHistory(
    orgId: string,
    id: string,
    user: AuthenticatedUser,
  ): Promise<AiScanConsentView[]> {
    await this.role(orgId, user, MemberRole.ADMIN);
    await this.find(orgId, id);
    const rows = await this.consents.find({
      where: { endpoint: { id } },
      relations: { given_by: true, withdrawn_by: true },
      order: { given_on: "DESC" },
    });
    return rows.map(consentView);
  }

  /** Gives consent to the hosted endpoint as it is now: renews it, or re-enables it after a withdrawal. */
  async giveConsent(
    orgId: string,
    id: string,
    body: AiScanConsentBody,
    user: AuthenticatedUser,
  ): Promise<string> {
    await this.role(orgId, user, MemberRole.ADMIN);
    const endpoint = await this.hostedEndpoint(orgId, id);
    checkConsent(body);
    const consentId = await this.endpoints.manager.transaction((tx) =>
      this.recordConsent(tx, endpoint, user),
    );
    await this.auditConsentGiven(orgId, endpoint, user);
    return consentId;
  }

  /** Withdraws the endpoint's consent: it is disabled and its active scans stop. */
  async withdrawConsent(
    orgId: string,
    id: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.role(orgId, user, MemberRole.ADMIN);
    const endpoint = await this.hostedEndpoint(orgId, id);
    const state = consentState(
      endpoint,
      (await latestConsents(this.consents, [id])).get(id),
    );
    if (state === AiScanConsentState.WITHDRAWN) return;
    await this.endConsents(id, user);
    await this.auditLog.addAuditLog(
      ActionType.AiScanConsentWithdrawn,
      `The User withdrew consent to send source code to Anthropic through the AI scan endpoint ${endpoint.name}.`,
      orgId,
      user.userId,
    );
    await this.aiScans.stopEndpointScans(orgId, id, CONSENT_WITHDRAWN, user);
  }

  // Marks every consent of the endpoint still in force as withdrawn by the user.
  private async endConsents(
    id: string,
    user: AuthenticatedUser,
  ): Promise<void> {
    await this.consents.update(
      { endpoint: { id }, withdrawn_on: IsNull() },
      { withdrawn_on: new Date(), withdrawn_by: { id: user.userId } },
    );
  }

  private async hostedEndpoint(
    orgId: string,
    id: string,
  ): Promise<AiScanEndpoint> {
    const endpoint = await this.find(orgId, id);
    // Local endpoints need no consent.
    if (!isHosted(endpoint)) {
      throw new EntityNotFound();
    }
    return endpoint;
  }

  /** The release-shipped prices that prefill the Anthropic form. */
  async prices(
    orgId: string,
    user: AuthenticatedUser,
  ): Promise<AnthropicPrices> {
    await this.role(orgId, user, MemberRole.ADMIN);
    return {
      default_model: ANTHROPIC_DEFAULT_MODEL,
      models: { ...ANTHROPIC_PRICES },
    };
  }

  /** Runs the preflight on a saved endpoint and stores the result. */
  async test(
    orgId: string,
    id: string,
    user: AuthenticatedUser,
  ): Promise<AiScanEndpointTestResult> {
    await this.role(orgId, user, MemberRole.ADMIN);
    const endpoint = await this.find(orgId, id);
    const result = await this.preflight(endpoint);
    const checkedAt = await this.storeResult(id, result);
    this.logger.log("AI scan endpoint tested", {
      organizationId: orgId,
      endpointId: id,
      ok: result.ok,
    });
    return { ...result, checked_at: checkedAt };
  }

  private preflight(e: AiScanEndpoint): Promise<AiScanEndpointPreflight> {
    if (isHosted(e)) {
      return preflightAnthropic({
        base_url: e.base_url,
        model: e.model,
        api_key: storedKey(e),
      });
    }
    return preflightOllama(e);
  }
}
