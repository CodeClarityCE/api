import { Test, type TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { In, type Repository } from "typeorm";

import type { Package } from "src/codeclarity_modules/knowledge/package/package.entity";
import { PackageRepository } from "src/codeclarity_modules/knowledge/package/package.repository";
import { Result } from "src/codeclarity_modules/results/result.entity";
import {
  EntityNotFound,
  PluginFailed,
  PluginResultNotAvailable,
  UnknownWorkspace,
} from "src/types/error.types";

import { LicensesUtilsService } from "../../licenses/utils/utils";
import { VulnerabilitiesUtilsService } from "../../vulnerabilities/utils/utils.service";
import type { Output as VulnsOutput } from "../../vulnerabilities/vulnerabilities.types";
import { type Output as SBOMOutput, Status } from "../sbom.types";

import { SbomUtilsService } from "./utils";

describe("SbomUtilsService", () => {
  let service: SbomUtilsService;
  let resultRepository: jest.Mocked<Repository<Result>>;
  let vulnerabilitiesUtilsService: jest.Mocked<VulnerabilitiesUtilsService>;
  let packageRepository: jest.Mocked<PackageRepository>;

  const mockAnalysisId = "test-analysis-id";
  const mockWorkspace = "test-workspace";

  const createMockSBOMOutput = (
    overrides: Partial<SBOMOutput> = {},
  ): SBOMOutput => ({
    workspaces: {
      [mockWorkspace]: {
        dependencies: {
          "test-package": {
            "1.0.0": {
              Key: "test-package@1.0.0",
              Requires: { "other-package": "^1.0.0" },
              Dependencies: { "other-package": "1.0.0" },
              Optional: false,
              Bundled: false,
              Dev: false,
              Prod: true,
              Direct: true,
              Transitive: false,
              Licenses: ["MIT"],
            },
          },
        },
        start: {
          dependencies: [
            {
              name: "test-package",
              version: "1.0.0",
              constraint: "^1.0.0",
            },
          ],
        },
      },
    },
    analysis_info: {
      status: Status.Success,
      private_errors: [],
      public_errors: [],
      project_name: "test-project",
      working_directory: "/path/to/project",
      package_manager: "npm",
      lock_file_version: 1,
      lock_file_path: "/path/to/package-lock.json",
      package_file_path: "/path/to/package.json",
      relative_lock_file_path: "package-lock.json",
      relative_package_file_path: "package.json",
      analysis_start_time: "2023-01-01T00:00:00Z",
      analysis_end_time: "2023-01-01T00:01:00Z",
      analysis_delta_time: 60000,
      version_seperator: "@",
      import_path_seperator: "/",
      default_workspace_name: "default",
      self_managed_workspace_name: "self",
      work_spaces_used: false,
      work_space_package_file_paths: {},
      stats: {},
    },
    ...overrides,
  });

  const createMockVulnsOutput = (): VulnsOutput =>
    ({
      workspaces: {
        [mockWorkspace]: {
          Vulnerabilities: [
            {
              VulnerabilityId: "CVE-2023-1234",
              AffectedDependency: "test-package",
              AffectedVersion: "1.0.0",
              Severity: {
                SeverityClass: "HIGH",
                Severity: 8.0,
              },
            },
          ],
        },
      },
    }) as any;

  const createMockResult = (sbom: SBOMOutput): Result =>
    ({
      id: "result-id",
      plugin: "js-sbom",
      result: sbom as any,
      analysis: {
        id: mockAnalysisId,
        created_on: new Date("2023-01-01T00:00:00Z"),
      },
    }) as any;

  beforeEach(async () => {
    const mockResultRepository = {
      findOne: jest.fn(),
      find: jest.fn(),
    };

    const mockVulnerabilitiesUtilsService = {
      getVulnsResult: jest.fn(),
    };

    const mockLicensesUtilsService = {};

    const mockPackageRepository = {
      getVersionInfo: jest.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SbomUtilsService,
        {
          provide: getRepositoryToken(Result, "codeclarity"),
          useValue: mockResultRepository,
        },
        {
          provide: VulnerabilitiesUtilsService,
          useValue: mockVulnerabilitiesUtilsService,
        },
        {
          provide: LicensesUtilsService,
          useValue: mockLicensesUtilsService,
        },
        {
          provide: PackageRepository,
          useValue: mockPackageRepository,
        },
      ],
    }).compile();

    service = module.get<SbomUtilsService>(SbomUtilsService);
    resultRepository = module.get(getRepositoryToken(Result, "codeclarity"));
    vulnerabilitiesUtilsService = module.get(VulnerabilitiesUtilsService);
    packageRepository = module.get(PackageRepository);
  });

  describe("getSbomData", () => {
    it("should return empty array when SBOM is successfully retrieved", async () => {
      const mockSBOM = createMockSBOMOutput();
      resultRepository.findOne.mockResolvedValue(createMockResult(mockSBOM));

      const result = await service.getSbomData(mockAnalysisId, mockWorkspace);

      expect(result).toEqual([]);
      expect(resultRepository.findOne).toHaveBeenCalledWith({
        relations: { analysis: true },
        where: {
          analysis: { id: mockAnalysisId },
          plugin: In(["js-sbom", "php-sbom"]),
        },
        order: { created_on: "DESC", id: "DESC" },
        cache: true,
      });
    });

    it("should throw UnknownWorkspace when workspace does not exist", async () => {
      const mockSBOM = createMockSBOMOutput();
      resultRepository.findOne.mockResolvedValue(createMockResult(mockSBOM));

      await expect(
        service.getSbomData(mockAnalysisId, "nonexistent-workspace"),
      ).rejects.toThrow(UnknownWorkspace);
    });

    it("should throw PluginResultNotAvailable when result is not found", async () => {
      resultRepository.findOne.mockResolvedValue(null);

      await expect(
        service.getSbomData(mockAnalysisId, mockWorkspace),
      ).rejects.toThrow(PluginResultNotAvailable);
    });

    it("should throw PluginFailed when SBOM status is failure", async () => {
      const mockSBOM = createMockSBOMOutput({
        analysis_info: {
          ...createMockSBOMOutput().analysis_info,
          status: Status.Failure,
        },
      });
      resultRepository.findOne.mockResolvedValue(createMockResult(mockSBOM));

      await expect(
        service.getSbomData(mockAnalysisId, mockWorkspace),
      ).rejects.toThrow(PluginFailed);
    });
  });

  describe("getSbomResult", () => {
    it("should return SBOM output when result is found and status is success", async () => {
      const mockSBOM = createMockSBOMOutput();
      resultRepository.findOne.mockResolvedValue(createMockResult(mockSBOM));

      const result = await service.getSbomResult(mockAnalysisId);

      expect(result).toEqual(mockSBOM);
      expect(resultRepository.findOne).toHaveBeenCalledWith({
        relations: { analysis: true },
        where: {
          analysis: { id: mockAnalysisId },
          plugin: In(["js-sbom", "php-sbom"]),
        },
        order: { created_on: "DESC", id: "DESC" },
        cache: true,
      });
    });

    it("should throw PluginResultNotAvailable when result is not found", async () => {
      resultRepository.findOne.mockResolvedValue(null);

      await expect(service.getSbomResult(mockAnalysisId)).rejects.toThrow(
        PluginResultNotAvailable,
      );
    });

    it("should throw PluginFailed when SBOM status is failure", async () => {
      const mockSBOM = createMockSBOMOutput({
        analysis_info: {
          ...createMockSBOMOutput().analysis_info,
          status: Status.Failure,
        },
      });
      resultRepository.findOne.mockResolvedValue(createMockResult(mockSBOM));

      await expect(service.getSbomResult(mockAnalysisId)).rejects.toThrow(
        PluginFailed,
      );
    });

    it("should use correct query parameters", async () => {
      const mockSBOM = createMockSBOMOutput();
      resultRepository.findOne.mockResolvedValue(createMockResult(mockSBOM));

      await service.getSbomResult(mockAnalysisId);

      expect(resultRepository.findOne).toHaveBeenCalledWith({
        relations: { analysis: true },
        where: {
          analysis: { id: mockAnalysisId },
          plugin: In(["js-sbom", "php-sbom"]),
        },
        order: { created_on: "DESC", id: "DESC" },
        cache: true,
      });
    });
  });

  describe("getDependencyData", () => {
    const dependencyName = "test-package";
    const dependencyVersion = "1.0.0";

    const createMockPackageVersionInfo = (): Package =>
      ({
        id: "test-package-id",
        name: "test-package",
        description: "A test package",
        homepage: "https://test.com",
        repository: "https://github.com/test/test",
        latest_version: "1.1.0",
        license: "MIT",
        licenses: [{ type: "MIT", url: "https://opensource.org/licenses/MIT" }],
        source: { type: "npm", url: "https://npmjs.com/package/test-package" },
        time: new Date("2023-01-15T00:00:00Z"),
        fetched_at: null,
        keywords: ["test"],
        extra: {},
        versions: [
          {
            version: "1.0.0",
            dependencies: { lodash: "^4.0.0" },
            dev_dependencies: { jest: "^29.0.0" },
            extra: {
              Engines: { node: ">=14.0.0" },
              Time: new Date("2023-01-01T00:00:00Z"),
            },
          },
        ] as any,
      }) as Package;

    it("should return dependency details with vulnerability information", async () => {
      const mockSBOM = createMockSBOMOutput();
      const mockVulns = createMockVulnsOutput();
      const mockPackageInfo = createMockPackageVersionInfo();

      packageRepository.getVersionInfo.mockResolvedValue(mockPackageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(mockVulns);

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        mockSBOM,
      );

      expect(result).toEqual({
        name: dependencyName,
        version: "1.0.0",
        latest_version: "1.1.0",
        dependencies: { lodash: "^4.0.0" },
        dev_dependencies: { jest: "^29.0.0" },
        direct: true,
        transitive: false,
        source: { type: "npm", url: "https://npmjs.com/package/test-package" },
        package_manager: "npm",
        license: "MIT",
        engines: { node: ">=14.0.0" },
        release_date: new Date("2023-01-01T00:00:00Z"),
        lastest_release_date: new Date("2023-01-15T00:00:00Z"),
        vulnerabilities: ["CVE-2023-1234"],
        severity_dist: {
          critical: 0,
          high: 1,
          medium: 0,
          low: 0,
          none: 0,
        },
      });

      expect(packageRepository.getVersionInfo).toHaveBeenCalledWith(
        dependencyName,
        dependencyVersion,
        "javascript",
      );
      expect(vulnerabilitiesUtilsService.getVulnsResult).toHaveBeenCalledWith(
        mockAnalysisId,
      );
    });

    it("returns the version's license when the version records one", async () => {
      const mockPackageInfo = createMockPackageVersionInfo();
      mockPackageInfo.license = "BlueOak-1.0.0";
      mockPackageInfo.versions[0]!.extra = { license_expression: "ISC" };
      packageRepository.getVersionInfo.mockResolvedValue(mockPackageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(
        createMockVulnsOutput(),
      );

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        createMockSBOMOutput(),
      );

      expect(result.license).toBe("ISC");
    });

    it("should handle dependencies without vulnerabilities", async () => {
      const mockSBOM = createMockSBOMOutput();
      const mockVulns = {
        workspaces: {
          [mockWorkspace]: {
            Vulnerabilities: [],
          },
        },
      } as any;
      const mockPackageInfo = createMockPackageVersionInfo();

      packageRepository.getVersionInfo.mockResolvedValue(mockPackageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(mockVulns);

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        mockSBOM,
      );

      expect(result.vulnerabilities).toEqual([]);
      expect(result.severity_dist).toEqual({
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
        none: 0,
      });
    });

    it("should correctly count vulnerabilities by severity", async () => {
      const mockSBOM = createMockSBOMOutput();
      const mockVulns = {
        workspaces: {
          [mockWorkspace]: {
            Vulnerabilities: [
              {
                VulnerabilityId: "CVE-2023-1001",
                AffectedDependency: dependencyName,
                AffectedVersion: dependencyVersion,
                Severity: { SeverityClass: "CRITICAL" },
              },
              {
                VulnerabilityId: "CVE-2023-1002",
                AffectedDependency: dependencyName,
                AffectedVersion: dependencyVersion,
                Severity: { SeverityClass: "HIGH" },
              },
              {
                VulnerabilityId: "CVE-2023-1003",
                AffectedDependency: dependencyName,
                AffectedVersion: dependencyVersion,
                Severity: { SeverityClass: "MEDIUM" },
              },
              {
                VulnerabilityId: "CVE-2023-1004",
                AffectedDependency: dependencyName,
                AffectedVersion: dependencyVersion,
                Severity: { SeverityClass: "LOW" },
              },
              {
                VulnerabilityId: "CVE-2023-1005",
                AffectedDependency: dependencyName,
                AffectedVersion: dependencyVersion,
                Severity: { SeverityClass: "NONE" },
              },
            ],
          },
        },
      } as any;
      const mockPackageInfo = createMockPackageVersionInfo();

      packageRepository.getVersionInfo.mockResolvedValue(mockPackageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(mockVulns);

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        mockSBOM,
      );

      expect(result.vulnerabilities).toEqual([
        "CVE-2023-1001",
        "CVE-2023-1002",
        "CVE-2023-1003",
        "CVE-2023-1004",
        "CVE-2023-1005",
      ]);
      expect(result.severity_dist).toEqual({
        critical: 1,
        high: 1,
        medium: 1,
        low: 1,
        none: 1,
      });
    });

    it("should filter vulnerabilities for specific dependency and version", async () => {
      const mockSBOM = createMockSBOMOutput();
      const mockVulns = {
        workspaces: {
          [mockWorkspace]: {
            Vulnerabilities: [
              {
                VulnerabilityId: "CVE-2023-1001",
                AffectedDependency: dependencyName,
                AffectedVersion: dependencyVersion,
                Severity: { SeverityClass: "HIGH" },
              },
              {
                VulnerabilityId: "CVE-2023-1002",
                AffectedDependency: "other-package",
                AffectedVersion: "2.0.0",
                Severity: { SeverityClass: "CRITICAL" },
              },
              {
                VulnerabilityId: "CVE-2023-1003",
                AffectedDependency: dependencyName,
                AffectedVersion: "2.0.0",
                Severity: { SeverityClass: "MEDIUM" },
              },
            ],
          },
        },
      } as any;
      const mockPackageInfo = createMockPackageVersionInfo();

      packageRepository.getVersionInfo.mockResolvedValue(mockPackageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(mockVulns);

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        mockSBOM,
      );

      expect(result.vulnerabilities).toEqual(["CVE-2023-1001"]);
      expect(result.severity_dist).toEqual({
        critical: 0,
        high: 1,
        medium: 0,
        low: 0,
        none: 0,
      });
    });

    it("should handle transitive dependencies correctly", async () => {
      const mockSBOM = createMockSBOMOutput();
      mockSBOM.workspaces[mockWorkspace]!.dependencies[dependencyName]![
        dependencyVersion
      ]!.Transitive = true;

      const mockVulns = createMockVulnsOutput();
      const mockPackageInfo = createMockPackageVersionInfo();

      packageRepository.getVersionInfo.mockResolvedValue(mockPackageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(mockVulns);

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        mockSBOM,
      );

      expect(result.transitive).toBe(true);
    });

    it("reports a dependency that is both direct and transitive as direct", async () => {
      const mockSBOM = createMockSBOMOutput();
      const dep =
        mockSBOM.workspaces[mockWorkspace]!.dependencies[dependencyName]![
          dependencyVersion
        ]!;
      dep.Direct = true;
      dep.Transitive = true;

      packageRepository.getVersionInfo.mockResolvedValue(
        createMockPackageVersionInfo(),
      );
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(
        createMockVulnsOutput(),
      );

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        mockSBOM,
      );

      expect(result.direct).toBe(true);
      expect(result.transitive).toBe(true);
    });

    it("reports a dependency missing from the workspace start as not direct", async () => {
      const mockSBOM = createMockSBOMOutput();
      mockSBOM.workspaces[mockWorkspace]!.start = {
        dependencies: [
          { name: dependencyName, version: "0.9.0", constraint: "^0.9.0" },
        ],
      };

      packageRepository.getVersionInfo.mockResolvedValue(
        createMockPackageVersionInfo(),
      );
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(
        createMockVulnsOutput(),
      );

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        mockSBOM,
      );

      expect(result.direct).toBe(false);
    });

    it("returns null dates when the knowledge base has no release time", async () => {
      const packageInfo = createMockPackageVersionInfo();
      packageInfo.time = undefined as unknown as Date;
      packageInfo.versions[0]!.extra = { Engines: {} };

      packageRepository.getVersionInfo.mockResolvedValue(packageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(
        createMockVulnsOutput(),
      );

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        createMockSBOMOutput(),
      );

      expect(result.release_date).toBeNull();
      expect(result.lastest_release_date).toBeNull();
    });

    it("returns null dates when the package is not in the knowledge base", async () => {
      packageRepository.getVersionInfo.mockRejectedValue(new Error("missing"));
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(
        createMockVulnsOutput(),
      );

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        createMockSBOMOutput(),
      );

      expect(result.release_date).toBeNull();
      expect(result.lastest_release_date).toBeNull();
    });

    it("reads a PHP version's release date from its lowercase time key", async () => {
      const mockSBOM = createMockSBOMOutput();
      mockSBOM.workspaces[mockWorkspace]!.dependencies[dependencyName]![
        dependencyVersion
      ] = {
        ...mockSBOM.workspaces[mockWorkspace]!.dependencies[dependencyName]![
          dependencyVersion
        ]!,
        ecosystem: "packagist",
      } as never;
      const packageInfo = createMockPackageVersionInfo();
      packageInfo.versions[0]!.extra = { time: "2022-06-10T08:30:00+00:00" };

      packageRepository.getVersionInfo.mockResolvedValue(packageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(
        createMockVulnsOutput(),
      );

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        dependencyName,
        dependencyVersion,
        mockSBOM,
      );

      expect(packageRepository.getVersionInfo).toHaveBeenCalledWith(
        dependencyName,
        dependencyVersion,
        "php",
      );
      expect(result.release_date).toEqual(new Date("2022-06-10T08:30:00Z"));
    });

    it("should handle missing dependency in SBOM", async () => {
      const mockSBOM = createMockSBOMOutput();
      const mockVulns = createMockVulnsOutput();
      const mockPackageInfo = createMockPackageVersionInfo();

      packageRepository.getVersionInfo.mockResolvedValue(mockPackageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(mockVulns);

      await expect(
        service.getDependencyData(
          mockAnalysisId,
          mockWorkspace,
          "nonexistent-package",
          "1.0.0",
          mockSBOM,
        ),
      ).rejects.toThrow(EntityNotFound);
    });

    it("should handle missing version in SBOM", async () => {
      const mockSBOM = createMockSBOMOutput();
      const mockVulns = createMockVulnsOutput();
      const mockPackageInfo = createMockPackageVersionInfo();

      packageRepository.getVersionInfo.mockResolvedValue(mockPackageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(mockVulns);

      await expect(
        service.getDependencyData(
          mockAnalysisId,
          mockWorkspace,
          dependencyName,
          "2.0.0",
          mockSBOM,
        ),
      ).rejects.toThrow(EntityNotFound);
    });

    it("throws UnknownWorkspace for a workspace the SBOM does not have", async () => {
      await expect(
        service.getDependencyData(
          mockAnalysisId,
          "missing-workspace",
          dependencyName,
          dependencyVersion,
          createMockSBOMOutput(),
        ),
      ).rejects.toThrow(UnknownWorkspace);
    });

    it("throws UnknownWorkspace for a workspace the vulnerability results do not have", async () => {
      packageRepository.getVersionInfo.mockResolvedValue(
        createMockPackageVersionInfo(),
      );
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue({
        workspaces: {},
      } as any);

      await expect(
        service.getDependencyData(
          mockAnalysisId,
          mockWorkspace,
          dependencyName,
          dependencyVersion,
          createMockSBOMOutput(),
        ),
      ).rejects.toThrow(UnknownWorkspace);
    });
  });

  describe("a workspace with both npm and Composer dependencies", () => {
    // A JS and a PHP SBOM that both name their root workspace ".".
    const sbomWith = (
      name: string,
      version: string,
      packageManager: string,
    ): SBOMOutput => {
      const sbom = createMockSBOMOutput();
      sbom.analysis_info.package_manager = packageManager;
      sbom.workspaces = {
        ".": {
          dependencies: {
            [name]: {
              [version]: {
                ...sbom.workspaces[mockWorkspace]!.dependencies[
                  "test-package"
                ]!["1.0.0"]!,
                Key: `${name}@${version}`,
              },
            },
          },
          start: { dependencies: [{ name, version, constraint: version }] },
        },
      };
      return sbom;
    };

    beforeEach(() => {
      resultRepository.find.mockResolvedValue([
        {
          ...createMockResult(sbomWith("lodash", "4.17.20", "NPM")),
          plugin: "js-sbom",
        },
        {
          ...createMockResult(sbomWith("monolog/monolog", "2.9.1", "COMPOSER")),
          plugin: "php-sbom",
        },
      ] as Result[]);
      packageRepository.getVersionInfo.mockRejectedValue(new Error("missing"));
      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue({
        workspaces: { ".": { Vulnerabilities: [] } },
      } as any);
    });

    it("gives each dependency the package manager of the SBOM that found it", async () => {
      const { mergedSbom } = await service.getMergedSbomResults(mockAnalysisId);

      const composer = await service.getDependencyData(
        mockAnalysisId,
        ".",
        "monolog/monolog",
        "2.9.1",
        mergedSbom,
      );
      const npm = await service.getDependencyData(
        mockAnalysisId,
        ".",
        "lodash",
        "4.17.20",
        mergedSbom,
      );

      expect(mergedSbom.analysis_info.package_manager).toBe("multi-language");
      expect(composer.package_manager).toBe("COMPOSER");
      expect(npm.package_manager).toBe("NPM");
    });

    it.each(["constructor", "toString", "__proto__", "lodash"])(
      "keeps every version of a package named %s",
      async (name) => {
        const [first, second] = ["9.9.1-probe", "9.9.2-probe"];
        resultRepository.find.mockResolvedValue([
          {
            ...createMockResult(sbomWith(name, first, "NPM")),
            plugin: "js-sbom",
          },
          {
            ...createMockResult(sbomWith(name, second, "COMPOSER")),
            plugin: "php-sbom",
          },
        ] as Result[]);
        const shared: object[] = [
          Object,
          Object.prototype,
          Object.prototype.toString,
        ];

        try {
          const { mergedSbom } =
            await service.getMergedSbomResults(mockAnalysisId);

          const merged = JSON.stringify(
            mergedSbom.workspaces["."]!.dependencies,
          );
          const entries = Object.entries(JSON.parse(merged) as object);
          expect(entries).toHaveLength(1);
          expect(entries[0]![0]).toBe(name);
          expect(Object.keys(entries[0]![1] as object)).toEqual([
            first,
            second,
          ]);
          expect(shared.filter((o) => Object.hasOwn(o, first))).toHaveLength(0);
        } finally {
          for (const holder of shared) {
            Reflect.deleteProperty(holder, first);
            Reflect.deleteProperty(holder, second);
          }
        }
      },
    );
  });

  describe("error handling", () => {
    it("should propagate repository errors", async () => {
      const error = new Error("Database connection failed");
      resultRepository.findOne.mockRejectedValue(error);

      await expect(service.getSbomResult(mockAnalysisId)).rejects.toThrow(
        error,
      );
    });

    it("should propagate vulnerabilities service errors", async () => {
      const mockSBOM = createMockSBOMOutput();
      const mockPackageInfo = {
        id: "test-package-id",
        name: "test-package",
        description: "A test package",
        homepage: "https://test.com",
        repository: "https://github.com/test/test",
        latest_version: "1.1.0",
        license: "MIT",
        licenses: [{ type: "MIT", url: "https://opensource.org/licenses/MIT" }],
        source: { type: "npm", url: "https://npmjs.com/package/test-package" },
        time: new Date(),
        keywords: ["test"],
        extra: {},
        versions: [
          {
            version: "1.0.0",
            dependencies: {},
            dev_dependencies: {},
            extra: { Engines: {}, Time: new Date() },
          },
        ] as any,
      } as any;
      const error = new Error("Vulnerabilities service failed");

      packageRepository.getVersionInfo.mockResolvedValue(mockPackageInfo);
      vulnerabilitiesUtilsService.getVulnsResult.mockRejectedValue(error);

      await expect(
        service.getDependencyData(
          mockAnalysisId,
          mockWorkspace,
          "test-package",
          "1.0.0",
          mockSBOM,
        ),
      ).rejects.toThrow(error);
    });

    it("should handle package repository errors gracefully", async () => {
      const mockSBOM = createMockSBOMOutput();
      const mockVulns = createMockVulnsOutput();
      const error = new Error("Package repository failed");

      vulnerabilitiesUtilsService.getVulnsResult.mockResolvedValue(mockVulns);
      packageRepository.getVersionInfo.mockRejectedValue(error);

      const result = await service.getDependencyData(
        mockAnalysisId,
        mockWorkspace,
        "test-package",
        "1.0.0",
        mockSBOM,
      );

      // Should return dependency info even when package repository fails
      expect(result).toEqual(
        expect.objectContaining({
          name: "test-package",
          version: "1.0.0",
          vulnerabilities: expect.any(Array),
        }),
      );
    });
  });

  describe("service instantiation", () => {
    it("should be defined", () => {
      expect(service).toBeDefined();
    });

    it("should have correct dependencies injected", () => {
      expect(service["resultRepository"]).toBe(resultRepository);
      expect(service["vulnerabilitiesUtilsService"]).toBe(
        vulnerabilitiesUtilsService,
      );
      expect(service["packageRepository"]).toBe(packageRepository);
    });
  });
});
