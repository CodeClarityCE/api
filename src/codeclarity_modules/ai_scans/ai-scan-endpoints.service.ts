import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { Repository } from "typeorm";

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

import { AiScanEndpoint } from "./ai-scan-endpoint.entity";
import {
  AiScanEndpointCreateBody,
  AiScanEndpointKind,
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
  isMeasured,
  MIN_CONTEXT_LENGTH,
  type PriceTable,
} from "./ai-scan-endpoint.types";
import {
  isAddressAllowed,
  preflightAnthropic,
  preflightOllama,
} from "./ai-scan-endpoint-preflight";
import {
  AiScanEndpointAddressNotAllowed,
  AiScanEndpointIncomplete,
  AiScanPriceTableRequired,
  AiScanSecretsUnavailable,
} from "./ai-scans.errors";
import { AiScansService } from "./ai-scans.service";

const ENDPOINT_REMOVED = "Endpoint no longer available.";

// Changing one of these means the stored check no longer applies.
const CHECKED_FIELDS = ["kind", "model", "base_url", "context_length"] as const;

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
  const table = given ?? ANTHROPIC_PRICES[model];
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

  private static view(e: AiScanEndpoint, role: MemberRole): AiScanEndpointView {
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
      });
    }
    if (!isMemberRoleLessThan(role, MemberRole.ADMIN)) {
      Object.assign(view, {
        base_url: e.base_url,
        context_length: e.context_length,
        max_concurrent_scans: e.max_concurrent_scans,
        created_on: e.created_on,
      });
      if (e.kind === AiScanEndpointKind.ANTHROPIC) {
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
    return rows.map((e) => AiScanEndpointsService.view(e, role));
  }

  async create(
    orgId: string,
    body: AiScanEndpointCreateBody,
    user: AuthenticatedUser,
  ): Promise<string> {
    await this.role(orgId, user, MemberRole.ADMIN);
    const hosted = body.kind === AiScanEndpointKind.ANTHROPIC;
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
      sealKey(endpoint, body.api_key);
    }
    const saved = await this.endpoints.save(endpoint);
    await this.auditLog.addAuditLog(
      ActionType.AiScanEndpointCreated,
      `The User added the ${body.kind} AI scan endpoint ${body.name} (model ${model}).`,
      orgId,
      user.userId,
    );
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
    if (endpoint.kind === AiScanEndpointKind.ANTHROPIC) {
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
    const keyChanged =
      body.api_key !== undefined &&
      endpoint.kind === AiScanEndpointKind.ANTHROPIC;
    if (keyChanged) sealKey(endpoint, body.api_key!);
    if (
      endpoint.kind === AiScanEndpointKind.ANTHROPIC &&
      (!endpoint.key_ciphertext || endpoint.max_cost_per_scan_usd === null)
    ) {
      throw new AiScanEndpointIncomplete();
    }
    if (changed.length === 0 && !keyChanged) return;
    if (keyChanged || CHECKED_FIELDS.some((f) => changed.includes(f))) {
      endpoint.status = AiScanEndpointStatus.UNCHECKED;
      endpoint.status_error = null;
      endpoint.checked_at = null;
    }
    await this.endpoints.save(endpoint);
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
    if (body.kind !== AiScanEndpointKind.ANTHROPIC) {
      return preflightOllama({
        base_url: body.base_url!,
        model: body.model!,
        context_length: body.context_length ?? null,
      });
    }
    const key =
      body.api_key ?? storedKey(await this.find(orgId, body.endpoint_id!));
    return preflightAnthropic({
      base_url: body.base_url ?? ANTHROPIC_BASE_URL,
      model: body.model ?? ANTHROPIC_DEFAULT_MODEL,
      api_key: key,
    });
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
    const checkedAt = new Date();
    await this.endpoints.update(id, {
      status: result.ok
        ? AiScanEndpointStatus.OK
        : AiScanEndpointStatus.FAILING,
      status_error: result.error?.slice(0, 500) ?? null,
      checked_at: checkedAt,
    });
    this.logger.log("AI scan endpoint tested", {
      organizationId: orgId,
      endpointId: id,
      ok: result.ok,
    });
    return { ...result, checked_at: checkedAt };
  }

  private preflight(e: AiScanEndpoint): Promise<AiScanEndpointPreflight> {
    if (e.kind === AiScanEndpointKind.ANTHROPIC) {
      return preflightAnthropic({
        base_url: e.base_url,
        model: e.model,
        api_key: storedKey(e),
      });
    }
    return preflightOllama(e);
  }
}
