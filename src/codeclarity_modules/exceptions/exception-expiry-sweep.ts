import {
  Injectable,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { OrganizationLoggerService } from "src/base_modules/organizations/log/organizationLogger.service";
import { ActionType } from "src/base_modules/organizations/log/orgAuditLog.types";
import { CodeClarityLogger } from "src/services/logger.service";

import { TicketInstanceSync } from "../tickets/automation/ticket-instance-sync.service";

import { ExceptionEndReason, type ExceptionKind } from "./exception.types";
import { dayText, exceptionAuditText } from "./exception-wording";

// How often expired exceptions are ended
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;

/** Advisory lock key that lets one replica sweep at a time; distinct from the two-key duplicate lock. */
export const EXPIRY_SWEEP_LOCK = 460_001;

interface EndedException {
  organization_id: string;
  project_id: string | null;
  project_name: string | null;
  vulnerability_id: string;
  package: string | null;
  version: string | null;
  kind: ExceptionKind;
  expires_on: Date;
}

/** Ends exceptions whose expiry has passed on a timer, audits each and syncs their tickets. */
@Injectable()
export class ExceptionExpirySweep
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = CodeClarityLogger.forService(
    "ExceptionExpirySweep",
  );
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly organizationLogger: OrganizationLoggerService,
    private readonly ticketSync: TicketInstanceSync,
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
  ) {}

  onApplicationBootstrap(): void {
    // Test apps call sweep() themselves, so the timer never races their TRUNCATE.
    if (process.env["ENV"] === "test") return;
    this.timer = setInterval(() => void this.sweep(), SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Ends the expired exceptions and returns how many; 0 while another replica sweeps. */
  async sweep(): Promise<number> {
    try {
      const ended = await this.endExpired();
      const counts = new Map<string, number>();
      for (const { organization_id } of ended) {
        counts.set(organization_id, (counts.get(organization_id) ?? 0) + 1);
      }
      for (const [organizationId, count] of counts) {
        this.logger.log("Ended expired exceptions", { organizationId, count });
      }
      await this.syncTickets(ended);
      return ended.length;
    } catch (err) {
      this.logger.error(
        "Exception expiry sweep failed",
        err instanceof Error ? err : String(err),
      );
      return 0;
    }
  }

  // Ends and audits the expired exceptions in one transaction, unless another sweep holds the lock.
  private endExpired(): Promise<EndedException[]> {
    return this.dataSource.transaction(async (manager) => {
      // Transaction-scoped, since pgbouncer's transaction mode cannot keep a session lock.
      const [lock]: { locked: boolean }[] = await manager.query(
        `SELECT pg_try_advisory_xact_lock(${EXPIRY_SWEEP_LOCK}) AS locked`,
      );
      if (!lock?.locked) return [];
      // Ends at the expiry itself, the end time reads already showed.
      const ended: EndedException[] = await manager.query(
        `WITH ended AS (
           UPDATE vulnerability_exception
             SET ended_on = expires_on, end_reason = '${ExceptionEndReason.Expired}', updated_on = now()
           WHERE ended_on IS NULL AND expires_on <= now()
           RETURNING "organizationId", "projectId", vulnerability_id, package, version, kind, expires_on
         )
         SELECT e."organizationId" AS organization_id, e."projectId" AS project_id,
           p.name AS project_name, e.vulnerability_id, e.package, e.version, e.kind, e.expires_on
         FROM ended e
         LEFT JOIN project p ON p.id = e."projectId"`,
      );
      for (const exception of ended) {
        const project =
          exception.project_name === null
            ? null
            : { name: exception.project_name };
        await this.organizationLogger.addSystemAuditLog(
          ActionType.ExceptionExpired,
          `CodeClarity ended the exception recording ${exceptionAuditText({ ...exception, project })}: it expired on ${dayText(exception.expires_on)}.`,
          exception.organization_id,
          manager,
        );
      }
      return ended;
    });
  }

  // Syncs the tickets of each ended exception's scope once; an organization-wide one covers its projects.
  private async syncTickets(ended: EndedException[]): Promise<void> {
    const scopes = new Map<string, Set<string | null>>();
    for (const { organization_id, project_id } of ended) {
      const projects = scopes.get(organization_id) ?? new Set();
      projects.add(project_id);
      scopes.set(organization_id, projects);
    }
    for (const [organizationId, projects] of scopes) {
      const targets = projects.has(null) ? [null] : [...projects];
      for (const projectId of targets) {
        try {
          await this.ticketSync.syncCurrentAnalyses(organizationId, projectId);
        } catch (err) {
          // The next analysis of the project syncs its tickets again.
          this.logger.error(
            "Could not sync tickets after exceptions expired",
            err instanceof Error ? err : String(err),
            { organizationId, ...(projectId ? { projectId } : {}) },
          );
        }
      }
    }
  }
}
