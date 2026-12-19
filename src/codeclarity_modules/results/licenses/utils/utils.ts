import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";

import {
  Output as LicensesOutput,
  Status,
  WorkSpaceLicenseInfo,
} from "src/codeclarity_modules/results/licenses/licenses.types";
import {
  NEWEST_RESULT_FIRST,
  Result,
} from "src/codeclarity_modules/results/result.entity";
import { PluginFailed, PluginResultNotAvailable } from "src/types/error.types";
import { ownValue } from "src/utils/own-value";

@Injectable()
export class LicensesUtilsService {
  constructor(
    @InjectRepository(Result, "codeclarity")
    private resultRepository: Repository<Result>,
  ) {}

  async getLicensesResult(analysis_id: string): Promise<LicensesOutput> {
    // Try to get results from the multi-language license-finder plugin first
    let result = await this.resultRepository.findOne({
      relations: { analysis: true },
      where: {
        analysis: {
          id: analysis_id,
        },
        plugin: "license-finder",
      },
      order: NEWEST_RESULT_FIRST,
      cache: true,
    });

    // Fall back to js-license for backward compatibility
    result ??= await this.resultRepository.findOne({
      relations: { analysis: true },
      where: {
        analysis: {
          id: analysis_id,
        },
        plugin: "js-license",
      },
      order: NEWEST_RESULT_FIRST,
      cache: true,
    });

    if (!result) {
      throw new PluginResultNotAvailable();
    }

    const licenses: LicensesOutput = result.result as unknown as LicensesOutput;
    if (licenses.analysis_info.status === Status.Failure) {
      throw new PluginFailed();
    }
    return licenses;
  }

  /**
   * Filters license dependencies by ecosystem (e.g., 'npm', 'packagist')
   * Uses package naming patterns to determine ecosystem
   */
  filterLicensesByEcosystem(
    licensesOutput: LicensesOutput,
    ecosystem: string,
    workspace: string,
  ): LicensesOutput {
    const workspaceData = ownValue(licensesOutput.workspaces, workspace)!;
    // Only the dependencies of the ecosystem, without licenses left empty.
    const ofEcosystem = (
      licenses: Record<string, string[]>,
    ): Record<string, string[]> =>
      Object.fromEntries(
        Object.entries(licenses)
          .map(([licenseId, dependencies]): [string, string[]] => [
            licenseId,
            dependencies.filter(
              (dep) => this.detectPackageEcosystem(dep) === ecosystem,
            ),
          ])
          .filter(([, dependencies]) => dependencies.length > 0),
      );
    const filteredWorkspace: WorkSpaceLicenseInfo = {
      LicensesDepMap: ofEcosystem(workspaceData.LicensesDepMap),
      NonSpdxLicensesDepMap: ofEcosystem(workspaceData.NonSpdxLicensesDepMap),
      LicenseComplianceViolations: workspaceData.LicenseComplianceViolations,
      DependencyInfo: workspaceData.DependencyInfo,
    };

    return {
      ...licensesOutput,
      workspaces: {
        ...licensesOutput.workspaces,
        [workspace]: filteredWorkspace,
      },
    };
  }

  /**
   * Detects the ecosystem of a package based on naming patterns
   */
  private detectPackageEcosystem(packageName: string): string {
    // PHP packages often have vendor/package format
    if (packageName.includes("/") && !packageName.startsWith("@")) {
      return "packagist";
    }

    // Scoped npm packages start with @
    if (packageName.startsWith("@")) {
      return "npm";
    }

    // Most other single-name packages are likely npm
    // This is a heuristic that may need refinement
    return "npm";
  }
}
