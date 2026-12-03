import { Injectable } from "@nestjs/common";
import { InjectDataSource } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import type { InstanceException } from "src/codeclarity_modules/exceptions/exception.types";
import { INSTANCE_EXCEPTION_SQL } from "src/codeclarity_modules/exceptions/exception-match";
import { canonicalIdOf } from "src/codeclarity_modules/vulnerability_instances/vulnerability-instance-rows";

import type { Vulnerability } from "../vulnerabilities.types";

/** A workspace's findings after exceptions, with how many they matched. */
export interface ExceptedFindings {
  findings: Vulnerability[];
  /** Findings an active exception matches, whether or not they are kept */
  excepted: number;
}

interface InstanceExceptionRow {
  vulnerability_id: string;
  package: string;
  installed_version: string;
  ecosystem: string | null;
  exception: InstanceException | null;
}

const key = (id: string, pkg: string, version: string): string =>
  [id, pkg, version].join("\u0000");

@Injectable()
export class FindingExceptions {
  constructor(
    @InjectDataSource("codeclarity") private readonly dataSource: DataSource,
  ) {}

  /**
   * Attaches to each finding the exception matching its stored instance now,
   * then drops the excepted ones unless `show` (ADR 0028). An analysis whose
   * instances are not stored yet has no exceptions.
   */
  async apply(
    analysisId: string,
    workspace: string,
    findings: Vulnerability[],
    show: boolean,
  ): Promise<ExceptedFindings> {
    const rows: InstanceExceptionRow[] = await this.dataSource.query(
      `SELECT i.vulnerability_id, i.package, i.installed_version, i.ecosystem,
              ${INSTANCE_EXCEPTION_SQL} AS exception
       FROM vulnerability_instance i
       WHERE i."analysisId" = $1 AND i.workspace = $2`,
      [analysisId, workspace],
    );
    const instances = new Map(
      rows.map((row) => [
        key(row.vulnerability_id, row.package, row.installed_version),
        row,
      ]),
    );
    let excepted = 0;
    const kept = findings.filter((finding) => {
      const row = instances.get(
        key(
          canonicalIdOf(finding),
          finding.AffectedDependency,
          finding.AffectedVersion ?? "",
        ),
      );
      // Older results lack the ecosystem the stored instance derived.
      if (row?.ecosystem) finding.Ecosystem ??= row.ecosystem;
      if (!row?.exception) return true;
      finding.Exception = row.exception;
      excepted++;
      return show;
    });
    return { findings: kept, excepted };
  }
}
