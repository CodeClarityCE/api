import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";

import { AuthenticatedUser } from "src/base_modules/auth/auth.types";
import { OrganizationLoggerService } from "src/base_modules/organizations/log/organizationLogger.service";
import { ActionType } from "src/base_modules/organizations/log/orgAuditLog.types";
import {
  isMemberRoleLessThan,
  MemberRole,
} from "src/base_modules/organizations/memberships/orgMembership.types";
import { MembershipsRepository } from "src/base_modules/shared/repositories";
import { CodeClarityLogger } from "src/services/logger.service";
import { EntityNotFound, NotAuthorized } from "src/types/error.types";

import { AiScanEndpoint } from "./ai-scan-endpoint.entity";
import {
  AiScanEndpointCreateBody,
  AiScanEndpointPreflight,
  AiScanEndpointStatus,
  AiScanEndpointTestResult,
  AiScanEndpointUpdateBody,
  AiScanEndpointView,
  isMeasured,
  MIN_CONTEXT_LENGTH,
} from "./ai-scan-endpoint.types";
import {
  isAddressAllowed,
  preflightOllama,
  type PreflightTarget,
} from "./ai-scan-endpoint-preflight";
import { AiScanEndpointAddressNotAllowed } from "./ai-scans.errors";
import { AiScansService } from "./ai-scans.service";

const ENDPOINT_REMOVED = "Endpoint no longer available.";

// Changing one of these means the stored check no longer applies.
const CHECKED_FIELDS = ["kind", "model", "base_url", "context_length"] as const;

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
    await AiScanEndpointsService.assertAddressAllowed(body.base_url);
    const saved = await this.endpoints.save(
      this.endpoints.create({
        organization: { id: orgId },
        name: body.name,
        kind: body.kind,
        model: body.model,
        base_url: body.base_url,
        context_length: body.context_length ?? MIN_CONTEXT_LENGTH,
        max_concurrent_scans: body.max_concurrent_scans ?? 1,
        status: AiScanEndpointStatus.UNCHECKED,
        created_on: new Date(),
      }),
    );
    await this.auditLog.addAuditLog(
      ActionType.AiScanEndpointCreated,
      `The User added the ${body.kind} AI scan endpoint ${body.name} (model ${body.model}).`,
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
    ] as const) {
      const value = body[field];
      if (value === undefined || value === endpoint[field]) continue;
      Object.assign(endpoint, { [field]: value });
      changed.push(field);
    }
    if (changed.length === 0) return;
    if (CHECKED_FIELDS.some((f) => changed.includes(f))) {
      endpoint.status = AiScanEndpointStatus.UNCHECKED;
      endpoint.status_error = null;
      endpoint.checked_at = null;
    }
    await this.endpoints.save(endpoint);
    await this.auditLog.addAuditLog(
      ActionType.AiScanEndpointUpdated,
      `The User changed ${changed.join(", ")} of the AI scan endpoint ${endpoint.name}.`,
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
    body: AiScanEndpointCreateBody,
    user: AuthenticatedUser,
  ): Promise<AiScanEndpointPreflight> {
    await this.role(orgId, user, MemberRole.ADMIN);
    return this.preflight(body);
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

  private preflight(target: PreflightTarget): Promise<AiScanEndpointPreflight> {
    return preflightOllama(target);
  }
}
