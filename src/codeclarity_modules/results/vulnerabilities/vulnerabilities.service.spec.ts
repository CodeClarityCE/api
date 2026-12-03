import { Test, type TestingModule } from "@nestjs/testing";

import { AnalysesRepository } from "src/base_modules/analyses/analyses.repository";
import { AuthenticatedUser, ROLE } from "src/base_modules/auth/auth.types";
import { CWERepository } from "src/codeclarity_modules/knowledge/cwe/cwe.repository";
import { EPSSRepository } from "src/codeclarity_modules/knowledge/epss/epss.repository";
import { GCVERepository } from "src/codeclarity_modules/knowledge/gcve/gcve.repository";
import { NVDRepository } from "src/codeclarity_modules/knowledge/nvd/nvd.repository";
import { OSVRepository } from "src/codeclarity_modules/knowledge/osv/osv.repository";
import { VulnerabilityPolicyService } from "src/codeclarity_modules/policies/vulnerability/vulnerability.service";
import { FindingExceptions } from "src/codeclarity_modules/results/vulnerabilities/utils/finding-exceptions";
import { UnknownWorkspace } from "src/types/error.types";

import { AnalysisResultsService } from "../results.service";
import { SbomUtilsService } from "../sbom/utils/utils";

import { VulnerabilitiesFilterService } from "./utils/filter.service";
import { VulnerabilitiesSortService } from "./utils/sort.service";
import { VulnerabilitiesUtilsService } from "./utils/utils.service";
import { VulnerabilitiesService } from "./vulnerabilities.service";

describe("VulnerabilitiesService", () => {
  let service: VulnerabilitiesService;
  let analysisResultsService: AnalysisResultsService;
  let findingsUtilsService: VulnerabilitiesUtilsService;
  let findingsFilterService: VulnerabilitiesFilterService;

  const mockUser = new AuthenticatedUser("user-123", [ROLE.USER], true);

  const mockVulnsOutput = {
    workspaces: {
      default: {
        affected_vulnerabilities: {
          "vuln-1": {
            vulnerability_id: "vuln-1",
            affected_deps: ["package1@1.0.0"],
            sources: ["OSV"],
            severity: "HIGH",
          },
        },
      },
    },
    analysis_info: {
      public_errors: [],
      private_errors: [],
      analysis_start_time: "2024-01-01T00:00:00Z",
      analysis_end_time: "2024-01-01T01:00:00Z",
    },
  };

  const mockAnalysisResultsService = {
    checkAccess: jest.fn(),
  };

  const getFindingsDataMock = (): jest.Mock =>
    mockFindingsUtilsService.getFindingsData;
  const mockFindingsUtilsService = {
    getVulnsResult: jest.fn(),
    getMaliciousPackageAdvisories: jest.fn(),
    getKnowledgeSnapshot: jest.fn(),
    getFindingsData: jest.fn().mockResolvedValue([
      {
        vulnerability_id: "CVE-2024-1234",
        affected_deps: ["package1@1.0.0"],
        sources: ["OSV"],
        severity: "HIGH",
        AffectedDependency: "package1",
        AffectedVersion: "1.0.0",
        Sources: ["OSV"],
        VulnerabilityId: "CVE-2024-1234",
        Vulnerability: "CVE-2024-1234",
        Id: "vuln-1",
      },
    ]),
    // The view wraps whatever the getFindingsData mock returns.
    getFindingsView: jest.fn(async (...args: unknown[]): Promise<object> => ({
      findings: (await getFindingsDataMock()(...args)) as unknown,
      hidden_counts: { contradicted: 0, retired_all: 0 },
      source_verdicts_available: false,
    })),
  };

  const mockFindingsSortService = {
    sort: jest.fn().mockReturnValue([
      {
        vulnerability_id: "CVE-2024-1234",
        affected_deps: ["package1@1.0.0"],
        sources: ["OSV"],
        severity: "HIGH",
        AffectedDependency: "package1",
        AffectedVersion: "1.0.0",
        Sources: ["OSV"],
        VulnerabilityId: "CVE-2024-1234",
        Vulnerability: "CVE-2024-1234",
        Id: "vuln-1",
      },
    ]),
  };

  const mockFindingsFilterService = {
    filter: jest.fn().mockReturnValue([
      [
        {
          vulnerability_id: "CVE-2024-1234",
          affected_deps: ["package1@1.0.0"],
          sources: ["OSV"],
          severity: "HIGH",
          AffectedDependency: "package1",
          AffectedVersion: "1.0.0",
          Sources: ["OSV"],
          VulnerabilityId: "CVE-2024-1234",
          Vulnerability: "CVE-2024-1234",
          Id: "vuln-1",
        },
      ],
      {},
    ]),
  };

  const mockSbomUtilsService = {
    getSbomResult: jest.fn().mockResolvedValue({
      workspaces: {
        default: {},
      },
    }),
    getMergedSbomResults: jest.fn(),
  };

  const mockOSVRepository = {
    findOne: jest.fn(),
    find: jest.fn(),
    getVulnByCVEIDWithoutFailing: jest.fn().mockResolvedValue({
      summary: "Test OSV summary",
      details: "Test OSV details",
    }),
    getVulnByOSVIDWithoutFailing: jest.fn().mockResolvedValue({
      summary: "Test GHSA summary",
      details: "Test GHSA details",
    }),
  };

  const mockCWERepository = {
    findOne: jest.fn(),
    find: jest.fn(),
    getCWEWithoutFailing: jest.fn().mockResolvedValue({
      name: "Test CWE Name",
      description: "Test CWE Description",
      extended_description: "Test CWE Extended Description",
    }),
  };

  const mockNVDRepository = {
    findOne: jest.fn(),
    find: jest.fn(),
    getVulnWithoutFailing: jest.fn().mockResolvedValue({
      descriptions: [{ value: "Test NVD description" }],
    }),
  };

  const mockEPSSRepository = {
    findOne: jest.fn(),
    find: jest.fn(),
    getByCVE: jest.fn().mockResolvedValue({ percentile: 0.1, score: 0.05 }),
  };

  const mockGCVERepository = {
    getVulnByCVEId: jest.fn().mockResolvedValue(null),
  };

  const mockVulnerabilityPolicyService = {
    getVulnerabilityPoliciesMap: jest.fn().mockResolvedValue(new Map()),
  };

  // No exceptions: every finding is kept.
  const mockFindingExceptions = {
    apply: jest.fn((_a: string, _w: string, findings: unknown[]) =>
      Promise.resolve({ findings, excepted: 0 }),
    ),
  };

  const mockAnalysesRepository = {
    getAnalysisById: jest.fn(),
    getPreviousCompletedAnalysis: jest.fn(),
    saveAnalysis: jest.fn(),
    doesAnalysesBelongToProject: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VulnerabilitiesService,
        {
          provide: AnalysisResultsService,
          useValue: mockAnalysisResultsService,
        },
        {
          provide: VulnerabilitiesUtilsService,
          useValue: mockFindingsUtilsService,
        },
        {
          provide: VulnerabilitiesSortService,
          useValue: mockFindingsSortService,
        },
        {
          provide: VulnerabilitiesFilterService,
          useValue: mockFindingsFilterService,
        },
        {
          provide: SbomUtilsService,
          useValue: mockSbomUtilsService,
        },
        {
          provide: OSVRepository,
          useValue: mockOSVRepository,
        },
        {
          provide: CWERepository,
          useValue: mockCWERepository,
        },
        {
          provide: NVDRepository,
          useValue: mockNVDRepository,
        },
        {
          provide: EPSSRepository,
          useValue: mockEPSSRepository,
        },
        {
          provide: GCVERepository,
          useValue: mockGCVERepository,
        },
        {
          provide: VulnerabilityPolicyService,
          useValue: mockVulnerabilityPolicyService,
        },
        {
          provide: AnalysesRepository,
          useValue: mockAnalysesRepository,
        },
        {
          provide: FindingExceptions,
          useValue: mockFindingExceptions,
        },
      ],
    }).compile();

    service = module.get<VulnerabilitiesService>(VulnerabilitiesService);
    analysisResultsService = module.get<AnalysisResultsService>(
      AnalysisResultsService,
    );
    findingsUtilsService = module.get<VulnerabilitiesUtilsService>(
      VulnerabilitiesUtilsService,
    );
    findingsFilterService = module.get<VulnerabilitiesFilterService>(
      VulnerabilitiesFilterService,
    );

    jest.clearAllMocks();

    // Reset all mocks to their default state
    mockSbomUtilsService.getSbomResult.mockResolvedValue({
      workspaces: {
        default: {},
      },
    });
    mockSbomUtilsService.getMergedSbomResults.mockResolvedValue({
      mergedSbom: { workspaces: { default: { dependencies: {} } } },
      pluginResults: [],
    });
    mockFindingsUtilsService.getFindingsData.mockResolvedValue([]);
    mockAnalysisResultsService.checkAccess.mockResolvedValue(undefined);
    mockAnalysesRepository.getPreviousCompletedAnalysis.mockResolvedValue(null);
  });

  describe("getStats direct and transitive counts", () => {
    const finding = (
      dependency: string,
      version: string,
      vulnerabilityId: string,
    ): object => ({
      Id: vulnerabilityId,
      VulnerabilityId: vulnerabilityId,
      AffectedDependency: dependency,
      AffectedVersion: version,
      Sources: ["NVD"],
      Severity: null,
      Weaknesses: null,
    });

    const useSbom = (dependencies: object): void => {
      mockSbomUtilsService.getMergedSbomResults.mockResolvedValue({
        mergedSbom: { workspaces: { default: { dependencies } } },
        pluginResults: [],
      });
    };

    const getStats = (): ReturnType<VulnerabilitiesService["getStats"]> =>
      service.getStats(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
      );

    it("counts a dependency by its role in the SBOM", async () => {
      useSbom({
        direct: { "1.0.0": { Direct: true, Transitive: false } },
        deep: { "2.0.0": { Direct: false, Transitive: true } },
      });
      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        finding("direct", "1.0.0", "CVE-1"),
        finding("deep", "2.0.0", "CVE-2"),
      ]);

      const result = await getStats();

      expect(result.number_of_direct_vulnerabilities).toBe(1);
      expect(result.number_of_transitive_vulnerabilities).toBe(1);
    });

    it("counts a dependency that is both in both categories", async () => {
      useSbom({ both: { "1.0.0": { Direct: true, Transitive: true } } });
      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        finding("both", "1.0.0", "CVE-1"),
      ]);

      const result = await getStats();

      expect(result.number_of_direct_vulnerabilities).toBe(1);
      expect(result.number_of_transitive_vulnerabilities).toBe(1);
    });

    it("counts a dependency once when it has several vulnerabilities", async () => {
      useSbom({ dep: { "1.0.0": { Direct: true, Transitive: false } } });
      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        finding("dep", "1.0.0", "CVE-1"),
        finding("dep", "1.0.0", "CVE-2"),
      ]);

      const result = await getStats();

      expect(result.number_of_direct_vulnerabilities).toBe(1);
    });

    it("counts each version of a dependency by its own role", async () => {
      useSbom({
        dep: {
          "1.0.0": { Direct: true, Transitive: false },
          "2.0.0": { Direct: false, Transitive: true },
        },
      });
      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        finding("dep", "1.0.0", "CVE-1"),
        finding("dep", "2.0.0", "CVE-2"),
      ]);

      const result = await getStats();

      expect(result.number_of_direct_vulnerabilities).toBe(1);
      expect(result.number_of_transitive_vulnerabilities).toBe(1);
    });

    it("reads the lowercase flags written by the PHP SBOM plugin", async () => {
      useSbom({
        "vendor/direct": { "1.0.0": { direct: true, transitive: false } },
        "vendor/deep": { "1.0.0": { direct: false, transitive: true } },
      });
      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        finding("vendor/direct", "1.0.0", "CVE-1"),
        finding("vendor/deep", "1.0.0", "CVE-2"),
      ]);

      const result = await getStats();

      expect(result.number_of_direct_vulnerabilities).toBe(1);
      expect(result.number_of_transitive_vulnerabilities).toBe(1);
    });

    describe("compared with the previous analysis", () => {
      const severe = (dependency: string, vulnerabilityId: string): object => ({
        ...finding(dependency, "1.0.0", vulnerabilityId),
        Severity: {
          Severity: 9.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
      });

      const useAnalyses = (
        current: { dependencies: object; findings: object[] },
        previous: { dependencies: object; findings: object[] },
      ): void => {
        mockAnalysesRepository.getPreviousCompletedAnalysis.mockResolvedValue({
          id: "analysis-previous",
        });
        mockSbomUtilsService.getMergedSbomResults.mockImplementation(
          (id: string) => {
            const { dependencies } =
              id === "analysis-previous" ? previous : current;
            return Promise.resolve({
              mergedSbom: { workspaces: { default: { dependencies } } },
              pluginResults: [],
            });
          },
        );
        mockFindingsUtilsService.getFindingsData.mockImplementation(
          (id: string) =>
            Promise.resolve(
              id === "analysis-previous" ? previous.findings : current.findings,
            ),
        );
      };

      const direct = { "1.0.0": { Direct: true, Transitive: false } };
      const deep = { "1.0.0": { Direct: false, Transitive: true } };

      it("reports the change in direct and transitive counts", async () => {
        useAnalyses(
          {
            dependencies: { a: direct, b: direct, c: deep },
            findings: [
              finding("a", "1.0.0", "CVE-1"),
              finding("b", "1.0.0", "CVE-2"),
              finding("c", "1.0.0", "CVE-3"),
            ],
          },
          {
            dependencies: { a: direct, c: deep, d: deep, e: deep },
            findings: [
              finding("a", "1.0.0", "CVE-1"),
              finding("c", "1.0.0", "CVE-3"),
              finding("d", "1.0.0", "CVE-4"),
              finding("e", "1.0.0", "CVE-5"),
            ],
          },
        );

        const result = await getStats();

        expect(result.number_of_direct_vulnerabilities_diff).toBe(1);
        expect(result.number_of_transitive_vulnerabilities_diff).toBe(-2);
      });

      it("reports no change when a dependency stays in both roles", async () => {
        const both = { "1.0.0": { Direct: true, Transitive: true } };
        const scan = {
          dependencies: { a: both },
          findings: [finding("a", "1.0.0", "CVE-1")],
        };
        useAnalyses(scan, scan);

        const result = await getStats();

        expect(result.number_of_direct_vulnerabilities_diff).toBe(0);
        expect(result.number_of_transitive_vulnerabilities_diff).toBe(0);
      });

      it("counts a repeated vulnerability once on both sides", async () => {
        const scan = {
          dependencies: { a: direct, b: direct },
          findings: [severe("a", "CVE-1"), severe("b", "CVE-1")],
        };
        useAnalyses(scan, scan);

        const result = await getStats();

        expect(result.number_of_critical_diff).toBe(0);
        expect(result.number_of_vulnerabilities_diff).toBe(0);
      });

      it("compares against nothing when the previous results are unreadable", async () => {
        mockAnalysesRepository.getPreviousCompletedAnalysis.mockResolvedValue({
          id: "analysis-previous",
        });
        useSbom({ a: direct });
        mockSbomUtilsService.getMergedSbomResults
          .mockResolvedValueOnce({
            mergedSbom: {
              workspaces: { default: { dependencies: { a: direct } } },
            },
            pluginResults: [],
          })
          .mockRejectedValueOnce(new Error("no result"));
        mockFindingsUtilsService.getFindingsData.mockResolvedValue([
          finding("a", "1.0.0", "CVE-1"),
        ]);

        const result = await getStats();

        expect(result.number_of_direct_vulnerabilities_diff).toBe(1);
      });
    });

    it("does not count a finding missing from the SBOM", async () => {
      useSbom({});
      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        finding("ghost", "1.0.0", "CVE-1"),
      ]);

      const result = await getStats();

      expect(result.number_of_direct_vulnerabilities).toBe(0);
      expect(result.number_of_transitive_vulnerabilities).toBe(0);
    });
  });

  describe("getStats", () => {
    it("should return vulnerability analysis stats", async () => {
      const mockVulnsOutputWithArray = {
        ...mockVulnsOutput,
        workspaces: {
          default: {
            affected_vulnerabilities: {
              "vuln-1": {
                vulnerability_id: "vuln-1",
                affected_deps: ["package1@1.0.0"],
                sources: ["OSV"],
                severity: "HIGH",
              },
            },
            Vulnerabilities: [
              {
                vulnerability_id: "vuln-1",
                AffectedDependency: "package1",
                AffectedVersion: "1.0.0",
                Sources: ["OSV"],
              },
            ],
          },
        },
      };

      mockAnalysisResultsService.checkAccess.mockResolvedValue(undefined);
      mockFindingsUtilsService.getVulnsResult.mockResolvedValue(
        mockVulnsOutputWithArray,
      );

      const result = await service.getStats(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
      );

      expect(result).toBeDefined();
      expect(analysisResultsService.checkAccess).toHaveBeenCalledWith(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
      );
      expect(findingsUtilsService.getFindingsData).toHaveBeenCalledWith(
        "analysis-123",
        "default",
        undefined, // ecosystem_filter
        {}, // hidden filters
      );
    });

    it("should throw UnknownWorkspace when workspace does not exist", async () => {
      const mockSbomOutputEmptyWorkspace = {
        workspaces: {},
      };

      mockAnalysisResultsService.checkAccess.mockResolvedValue(undefined);
      mockSbomUtilsService.getMergedSbomResults.mockResolvedValue({
        mergedSbom: mockSbomOutputEmptyWorkspace,
        pluginResults: [],
      });

      await expect(
        service.getStats(
          "org-123",
          "project-123",
          "analysis-123",
          mockUser,
          "unknown",
        ),
      ).rejects.toThrow(UnknownWorkspace);
    });

    it("should handle findings with null severity", async () => {
      const mockFindingsNullSeverity = [
        {
          Id: "vuln-1",
          VulnerabilityId: "CVE-2024-1234",
          AffectedDependency: "package1",
          AffectedVersion: "1.0.0",
          Sources: ["OSV"],
          Severity: null,
          Weaknesses: null,
        },
      ];

      mockFindingsUtilsService.getFindingsData.mockResolvedValue(
        mockFindingsNullSeverity,
      );

      const result = await service.getStats(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
      );

      expect(result.number_of_none).toBe(1);
      expect(result.max_severity).toBe(0);
      expect(result.mean_severity).toBe(0);
    });

    it("should handle findings with OWASP Top 10 2021 weaknesses", async () => {
      const mockFindingsWithWeaknesses = [
        {
          Id: "vuln-1",
          VulnerabilityId: "CVE-2024-1234",
          AffectedDependency: "package1",
          AffectedVersion: "1.0.0",
          Sources: ["OSV"],
          Severity: {
            Severity: 7.5,
            ConfidentialityImpact: "HIGH",
            IntegrityImpact: "HIGH",
            AvailabilityImpact: "HIGH",
          },
          Weaknesses: [
            { WeaknessId: "CWE-79", OWASPTop10Id: "1345" },
            { WeaknessId: "CWE-89", OWASPTop10Id: "1347" },
          ],
        },
      ];

      mockFindingsUtilsService.getFindingsData.mockResolvedValue(
        mockFindingsWithWeaknesses,
      );

      const result = await service.getStats(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
      );

      expect(result.number_of_owasp_top_10_2021_a1).toBe(1);
      expect(result.number_of_owasp_top_10_2021_a3).toBe(1);
    });

    it("should handle findings with CVSS v2 and v3 metrics", async () => {
      const mockFindingsWithCVSS = [
        {
          Id: "vuln-1",
          VulnerabilityId: "CVE-2024-1234",
          AffectedDependency: "package1",
          AffectedVersion: "1.0.0",
          Sources: ["OSV"],
          Severity: {
            Severity: 7.5,
            ConfidentialityImpact: "COMPLETE",
            IntegrityImpact: "PARTIAL",
            AvailabilityImpact: "LOW",
          },
          Weaknesses: null,
        },
      ];

      mockFindingsUtilsService.getFindingsData.mockResolvedValue(
        mockFindingsWithCVSS,
      );

      const result = await service.getStats(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
      );

      expect(result.mean_confidentiality_impact).toBe(1.0);
      expect(result.mean_integrity_impact).toBe(0.5);
      expect(result.mean_availability_impact).toBe(0.5);
    });

    it("should handle different severity levels", async () => {
      const mockFindingsWithSeverities = [
        {
          Id: "vuln-1",
          VulnerabilityId: "CVE-2024-1234",
          AffectedDependency: "package1",
          AffectedVersion: "1.0.0",
          Sources: ["OSV"],
          Severity: {
            Severity: 0.0,
            ConfidentialityImpact: "NONE",
            IntegrityImpact: "NONE",
            AvailabilityImpact: "NONE",
          },
          Weaknesses: null,
        },
        {
          Id: "vuln-2",
          VulnerabilityId: "CVE-2024-5678",
          AffectedDependency: "package2",
          AffectedVersion: "2.0.0",
          Sources: ["OSV"],
          Severity: {
            Severity: 1.0,
            ConfidentialityImpact: "LOW",
            IntegrityImpact: "LOW",
            AvailabilityImpact: "LOW",
          },
          Weaknesses: null,
        },
        {
          Id: "vuln-3",
          VulnerabilityId: "CVE-2024-9012",
          AffectedDependency: "package3",
          AffectedVersion: "3.0.0",
          Sources: ["OSV"],
          Severity: {
            Severity: 5.0,
            ConfidentialityImpact: "MEDIUM",
            IntegrityImpact: "MEDIUM",
            AvailabilityImpact: "MEDIUM",
          },
          Weaknesses: null,
        },
        {
          Id: "vuln-4",
          VulnerabilityId: "CVE-2024-3456",
          AffectedDependency: "package4",
          AffectedVersion: "4.0.0",
          Sources: ["OSV"],
          Severity: {
            Severity: 8.9,
            ConfidentialityImpact: "HIGH",
            IntegrityImpact: "HIGH",
            AvailabilityImpact: "HIGH",
          },
          Weaknesses: null,
        },
        {
          Id: "vuln-5",
          VulnerabilityId: "CVE-2024-7890",
          AffectedDependency: "package5",
          AffectedVersion: "5.0.0",
          Sources: ["OSV"],
          Severity: {
            Severity: 9.8,
            ConfidentialityImpact: "CRITICAL",
            IntegrityImpact: "CRITICAL",
            AvailabilityImpact: "CRITICAL",
          },
          Weaknesses: null,
        },
      ];

      mockFindingsUtilsService.getFindingsData.mockResolvedValue(
        mockFindingsWithSeverities,
      );

      const result = await service.getStats(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
      );

      expect(result.number_of_none).toBe(1);
      expect(result.number_of_low).toBe(1);
      expect(result.number_of_medium).toBe(1);
      expect(result.number_of_high).toBe(1);
      expect(result.number_of_critical).toBe(1);
      expect(result.max_severity).toBe(9.8);
    });

    it("should handle all OWASP Top 10 2021 categories", async () => {
      const mockFindingsWithAllOWASP = [
        {
          Id: "vuln-1",
          VulnerabilityId: "CVE-2024-1234",
          AffectedDependency: "package1",
          AffectedVersion: "1.0.0",
          Sources: ["OSV"],
          Severity: {
            Severity: 7.5,
            ConfidentialityImpact: "HIGH",
            IntegrityImpact: "HIGH",
            AvailabilityImpact: "HIGH",
          },
          Weaknesses: [
            { WeaknessId: "CWE-79", OWASPTop10Id: "1345" },
            { WeaknessId: "CWE-89", OWASPTop10Id: "1346" },
            { WeaknessId: "CWE-798", OWASPTop10Id: "1347" },
            { WeaknessId: "CWE-611", OWASPTop10Id: "1348" },
            { WeaknessId: "CWE-862", OWASPTop10Id: "1349" },
            { WeaknessId: "CWE-1188", OWASPTop10Id: "1352" },
            { WeaknessId: "CWE-614", OWASPTop10Id: "1353" },
            { WeaknessId: "CWE-1275", OWASPTop10Id: "1354" },
            { WeaknessId: "CWE-1021", OWASPTop10Id: "1355" },
            { WeaknessId: "CWE-918", OWASPTop10Id: "1356" },
          ],
        },
      ];

      mockFindingsUtilsService.getFindingsData.mockResolvedValue(
        mockFindingsWithAllOWASP,
      );

      const result = await service.getStats(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
      );

      expect(result.number_of_owasp_top_10_2021_a1).toBe(1);
      expect(result.number_of_owasp_top_10_2021_a2).toBe(1);
      expect(result.number_of_owasp_top_10_2021_a3).toBe(1);
      expect(result.number_of_owasp_top_10_2021_a4).toBe(1);
      expect(result.number_of_owasp_top_10_2021_a5).toBe(1);
      expect(result.number_of_owasp_top_10_2021_a6).toBe(1);
      expect(result.number_of_owasp_top_10_2021_a7).toBe(1);
      expect(result.number_of_owasp_top_10_2021_a8).toBe(1);
      expect(result.number_of_owasp_top_10_2021_a9).toBe(1);
      expect(result.number_of_owasp_top_10_2021_a10).toBe(1);
    });

    it("should handle empty findings array", async () => {
      const result = await service.getStats(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
      );

      expect(result.number_of_issues).toBe(0);
      expect(result.number_of_vulnerabilities).toBe(0);
      expect(result.number_of_vulnerable_dependencies).toBe(0);
      expect(result.mean_severity).toBe(0);
      expect(result.max_severity).toBe(0);
    });

    it("should handle access check failure", async () => {
      const accessError = new Error("Access denied");
      mockAnalysisResultsService.checkAccess.mockRejectedValue(accessError);

      await expect(
        service.getStats(
          "org-123",
          "project-123",
          "analysis-123",
          mockUser,
          "default",
        ),
      ).rejects.toThrow("Access denied");

      expect(findingsUtilsService.getVulnsResult).not.toHaveBeenCalled();
    });
  });

  describe("getVulnerabilities", () => {
    it("should return paginated vulnerabilities data", async () => {
      // Mock the external repositories to avoid the "includes" error
      mockNVDRepository.getVulnWithoutFailing.mockResolvedValue(null);
      mockOSVRepository.getVulnByCVEIDWithoutFailing.mockResolvedValue(null);

      mockAnalysisResultsService.checkAccess.mockResolvedValue(undefined);
      mockFindingsUtilsService.getVulnsResult.mockResolvedValue(
        mockVulnsOutput,
      );
      mockFindingsFilterService.filter.mockReturnValue([[], {}]);
      mockFindingsSortService.sort.mockReturnValue([]);

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        undefined,
        undefined,
      );

      expect(result).toBeDefined();
      expect(result.data).toBeDefined();
      expect(analysisResultsService.checkAccess).toHaveBeenCalledWith(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
      );
      expect(findingsUtilsService.getFindingsData).toHaveBeenCalledWith(
        "analysis-123",
        "default",
        undefined, // ecosystem_filter
        {}, // hidden filters
      );
    });

    it("should handle active filters", async () => {
      mockAnalysisResultsService.checkAccess.mockResolvedValue(undefined);
      mockFindingsUtilsService.getVulnsResult.mockResolvedValue(
        mockVulnsOutput,
      );
      mockFindingsFilterService.filter.mockReturnValue([[], {}]);
      mockFindingsSortService.sort.mockReturnValue([]);

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        "[HIGH,CRITICAL]",
        "test",
      );

      expect(result).toBeDefined();
      expect(findingsFilterService.filter).toHaveBeenCalled();
    });

    it("should handle access check failure", async () => {
      const accessError = new Error("Access denied");
      mockAnalysisResultsService.checkAccess.mockRejectedValue(accessError);

      await expect(
        service.getVulnerabilities(
          "org-123",
          "project-123",
          "analysis-123",
          mockUser,
          "default",
          0,
          20,
          "severity",
          "desc",
          undefined,
          undefined,
        ),
      ).rejects.toThrow("Access denied");
    });

    it("should handle vulnerability merging with multiple affected dependencies", async () => {
      const mockFindingsWithDuplicates = [
        {
          Id: "vuln-1",
          VulnerabilityId: "CVE-2024-1234",
          AffectedDependency: "package1",
          AffectedVersion: "1.0.0",
          Sources: ["OSV"],
          Severity: {
            Severity: 7.5,
            ConfidentialityImpact: "HIGH",
            IntegrityImpact: "HIGH",
            AvailabilityImpact: "HIGH",
          },
          Weaknesses: [],
          OSVMatch: {
            Vulnerability: { Vlai_score: 0.8, Vlai_confidence: 0.9 },
          },
          NVDMatch: {
            Vulnerability: { Vlai_score: 0.7, Vlai_confidence: 0.8 },
          },
          Conflict: false,
        },
        {
          Id: "vuln-2",
          VulnerabilityId: "CVE-2024-1234",
          AffectedDependency: "package2",
          AffectedVersion: "2.0.0",
          Sources: ["NVD"],
          Severity: {
            Severity: 7.5,
            ConfidentialityImpact: "HIGH",
            IntegrityImpact: "HIGH",
            AvailabilityImpact: "HIGH",
          },
          Weaknesses: [],
          OSVMatch: null,
          NVDMatch: {
            Vulnerability: { Vlai_score: 0.7, Vlai_confidence: 0.8 },
          },
          Conflict: false,
        },
      ];

      mockFindingsUtilsService.getFindingsData.mockResolvedValue(
        mockFindingsWithDuplicates,
      );

      const expectedMergedVulnerability = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        Vulnerability: "CVE-2024-1234",
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        Affected: [
          {
            Sources: ["OSV"],
            AffectedDependency: "package1",
            AffectedVersion: "1.0.0",
            VulnerabilityId: "CVE-2024-1234",
            OSVMatch: {
              Vulnerability: { Vlai_score: 0.8, Vlai_confidence: 0.9 },
            },
            NVDMatch: {
              Vulnerability: { Vlai_score: 0.7, Vlai_confidence: 0.8 },
            },
            Severity: {
              Severity: 7.5,
              ConfidentialityImpact: "HIGH",
              IntegrityImpact: "HIGH",
              AvailabilityImpact: "HIGH",
            },
            Weaknesses: [],
            Conflict: false,
          },
          {
            Sources: ["NVD"],
            AffectedDependency: "package2",
            AffectedVersion: "2.0.0",
            VulnerabilityId: "CVE-2024-1234",
            OSVMatch: null,
            NVDMatch: {
              Vulnerability: { Vlai_score: 0.7, Vlai_confidence: 0.8 },
            },
            Severity: {
              Severity: 7.5,
              ConfidentialityImpact: "HIGH",
              IntegrityImpact: "HIGH",
              AvailabilityImpact: "HIGH",
            },
            Weaknesses: [],
            Conflict: false,
          },
        ],
        Description: "",
        Sources: ["OSV"],
        Conflict: false,
        VLAI: [
          { Source: "Osv", Score: 0.8, Confidence: 0.9 },
          { Source: "Nvd", Score: 0.7, Confidence: 0.8 },
        ],
        EPSS: { Score: 0.05, Percentile: 0.1 },
      };

      mockFindingsFilterService.filter.mockReturnValue([
        [expectedMergedVulnerability],
        {},
      ]);
      mockFindingsSortService.sort.mockReturnValue([
        expectedMergedVulnerability,
      ]);

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        undefined,
        undefined,
      );

      expect(result.data).toHaveLength(1);
      expect(
        (result.data as { Affected: unknown[]; VLAI: unknown[] }[])[0]!
          .Affected,
      ).toHaveLength(2);
      expect(
        (result.data as { Affected: unknown[]; VLAI: unknown[] }[])[0]!.VLAI,
      ).toHaveLength(2);
    });

    it("should handle CVE vulnerability descriptions", async () => {
      const mockCVEFinding = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        AffectedDependency: "package1",
        AffectedVersion: "1.0.0",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        OSVMatch: null,
        NVDMatch: null,
        Conflict: false,
      };

      const mockMergedCVEFinding = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        Vulnerability: "CVE-2024-1234",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        Affected: [
          {
            Sources: ["OSV"],
            AffectedDependency: "package1",
            AffectedVersion: "1.0.0",
            VulnerabilityId: "CVE-2024-1234",
            OSVMatch: null,
            NVDMatch: null,
            Severity: {
              Severity: 7.5,
              ConfidentialityImpact: "HIGH",
              IntegrityImpact: "HIGH",
              AvailabilityImpact: "HIGH",
            },
            Weaknesses: [],
            Conflict: false,
          },
        ],
        Description: "",
        Conflict: false,
        VLAI: [],
        EPSS: { Score: 0.05, Percentile: 0.1 },
      };

      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        mockCVEFinding,
      ]);
      mockFindingsFilterService.filter.mockReturnValue([
        [mockMergedCVEFinding],
        {},
      ]);
      mockFindingsSortService.sort.mockReturnValue([mockMergedCVEFinding]);

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        undefined,
        undefined,
      );

      expect(mockNVDRepository.getVulnWithoutFailing).toHaveBeenCalledWith(
        "CVE-2024-1234",
        { includeRetired: true },
      );
      expect(
        mockOSVRepository.getVulnByCVEIDWithoutFailing,
      ).toHaveBeenCalledWith(
        "CVE-2024-1234",
        { name: "package1", ecosystem: undefined },
        { includeRetired: true },
      );
      expect((result.data as { Description: string }[])[0]!.Description).toBe(
        "#### .\n\n",
      );
    });

    it("lists GCVE only when GCVE matched, keeping its AI assessment", async () => {
      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        {
          Id: "vuln-1",
          VulnerabilityId: "CVE-2024-9999",
          AffectedDependency: "clone",
          AffectedVersion: "2.1.2",
          Sources: ["NVD"],
          Severity: { Severity: 9.8 },
          OSVMatch: null,
          NVDMatch: null,
          Conflict: { ConflictFlag: "NO_CONFLICT", ConflictWinner: "NVD" },
        },
      ]);
      mockFindingsFilterService.filter.mockImplementation(
        (findings: unknown[]) => [findings, {}],
      );
      mockFindingsSortService.sort.mockImplementation(
        (findings: unknown[]) => findings,
      );
      mockNVDRepository.getVulnWithoutFailing.mockResolvedValue(null);
      mockGCVERepository.getVulnByCVEId.mockResolvedValueOnce({
        vlai_score: "high",
        vlai_confidence: 0.7,
      });

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        undefined,
        undefined,
      );
      const [vuln] = result.data as {
        Sources: string[];
        VLAI: { Source: string }[];
      }[];

      expect(vuln!.Sources).toEqual(["NVD"]);
      expect(vuln!.VLAI.map((v) => v.Source)).toContain("GCVE");
    });

    describe("a CVE shared by several OSV records", () => {
      const jquery = { summary: "jquery summary", details: "jquery details" };
      const drupal = { summary: "", details: "drupal details" };
      afterEach(() => {
        mockOSVRepository.getVulnByCVEIDWithoutFailing.mockResolvedValue({
          summary: "Test OSV summary",
          details: "Test OSV details",
        });
        mockOSVRepository.getVulnByOSVIDWithoutFailing.mockResolvedValue({
          summary: "Test GHSA summary",
          details: "Test GHSA details",
        });
      });
      const listFor = async (osvMatch: unknown): Promise<string> => {
        const finding = {
          Id: "vuln-1",
          VulnerabilityId: "CVE-2019-11358",
          AffectedDependency: "jquery",
          AffectedVersion: "3.3.1",
          Sources: ["OSV"],
          Severity: { Severity: 6.1 },
          OSVMatch: osvMatch,
          NVDMatch: null,
          Conflict: { ConflictFlag: "MATCH_CORRECT", ConflictWinner: "OSV" },
        };
        mockFindingsUtilsService.getFindingsData.mockResolvedValue([finding]);
        mockFindingsFilterService.filter.mockImplementation(
          (findings: unknown[]) => [findings, {}],
        );
        mockFindingsSortService.sort.mockImplementation(
          (findings: unknown[]) => findings,
        );
        mockSbomUtilsService.getMergedSbomResults.mockResolvedValue({
          mergedSbom: {
            workspaces: { default: { dependencies: {} } },
            analysis_info: { package_manager: "NPM" },
          },
          pluginResults: [],
        });
        mockNVDRepository.getVulnWithoutFailing.mockResolvedValue(null);
        mockOSVRepository.getVulnByOSVIDWithoutFailing.mockImplementation(
          async (id: string) => (id === "GHSA-6c3j-c64m-qhgq" ? jquery : null),
        );
        mockOSVRepository.getVulnByCVEIDWithoutFailing.mockImplementation(
          async (_cve: string, pkg: { name: string; ecosystem?: string }) =>
            pkg?.name === "jquery" && pkg.ecosystem === "npm" ? jquery : drupal,
        );

        const result = await service.getVulnerabilities(
          "org-123",
          "project-123",
          "analysis-123",
          mockUser,
          "default",
          0,
          20,
          "severity",
          "desc",
          undefined,
          undefined,
        );
        return (result.data as { Description: string }[])[0]!.Description;
      };

      it("describes it with the record its source match names", async () => {
        const description = await listFor({
          Vulnerability: { id: "GHSA-6c3j-c64m-qhgq" },
        });

        expect(description).toContain("Jquery summary");
      });

      it("describes it with the record for the finding's package", async () => {
        const description = await listFor(null);

        expect(description).toContain("Jquery summary");
      });
    });

    it("should handle GHSA vulnerability descriptions", async () => {
      const mockGHSAFinding = {
        Id: "vuln-1",
        VulnerabilityId: "GHSA-xxxx-yyyy-zzzz",
        AffectedDependency: "package1",
        AffectedVersion: "1.0.0",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        OSVMatch: null,
        NVDMatch: null,
        Conflict: false,
      };

      const mockMergedGHSAFinding = {
        Id: "vuln-1",
        VulnerabilityId: "GHSA-xxxx-yyyy-zzzz",
        Vulnerability: "GHSA-xxxx-yyyy-zzzz",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        Affected: [
          {
            Sources: ["OSV"],
            AffectedDependency: "package1",
            AffectedVersion: "1.0.0",
            VulnerabilityId: "GHSA-xxxx-yyyy-zzzz",
            OSVMatch: null,
            NVDMatch: null,
            Severity: {
              Severity: 7.5,
              ConfidentialityImpact: "HIGH",
              IntegrityImpact: "HIGH",
              AvailabilityImpact: "HIGH",
            },
            Weaknesses: [],
            Conflict: false,
          },
        ],
        Description: "",
        Conflict: false,
        VLAI: [],
        EPSS: { Score: 0.05, Percentile: 0.1 },
      };

      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        mockGHSAFinding,
      ]);
      mockFindingsFilterService.filter.mockReturnValue([
        [mockMergedGHSAFinding],
        {},
      ]);
      mockFindingsSortService.sort.mockReturnValue([mockMergedGHSAFinding]);

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        undefined,
        undefined,
      );

      expect(
        mockOSVRepository.getVulnByOSVIDWithoutFailing,
      ).toHaveBeenCalledWith("GHSA-xxxx-yyyy-zzzz", { includeRetired: true });
      expect(
        (result.data as { Description: string }[])[0]!.Description,
      ).toContain("Test GHSA summary");
    });

    it("should handle weaknesses with CWE information", async () => {
      const mockFindingWithWeakness = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        AffectedDependency: "package1",
        AffectedVersion: "1.0.0",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [{ WeaknessId: "CWE-79", OWASPTop10Id: "1345" }],
        OSVMatch: null,
        NVDMatch: null,
        Conflict: false,
      };

      const mockMergedFindingWithWeakness = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        Vulnerability: "CVE-2024-1234",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [{ WeaknessId: "CWE-79", OWASPTop10Id: "1345" }],
        Affected: [
          {
            Sources: ["OSV"],
            AffectedDependency: "package1",
            AffectedVersion: "1.0.0",
            VulnerabilityId: "CVE-2024-1234",
            OSVMatch: null,
            NVDMatch: null,
            Severity: {
              Severity: 7.5,
              ConfidentialityImpact: "HIGH",
              IntegrityImpact: "HIGH",
              AvailabilityImpact: "HIGH",
            },
            Weaknesses: [{ WeaknessId: "CWE-79", OWASPTop10Id: "1345" }],
            Conflict: false,
          },
        ],
        Description: "",
        Conflict: false,
        VLAI: [],
        EPSS: { Score: 0.05, Percentile: 0.1 },
      };

      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        mockFindingWithWeakness,
      ]);
      mockFindingsFilterService.filter.mockReturnValue([
        [mockMergedFindingWithWeakness],
        {},
      ]);
      mockFindingsSortService.sort.mockReturnValue([
        mockMergedFindingWithWeakness,
      ]);

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        undefined,
        undefined,
      );

      expect(mockCWERepository.getCWEWithoutFailing).toHaveBeenCalledWith("79");
      expect(
        (
          result.data as {
            Weaknesses: { WeaknessName: string; WeaknessDescription: string }[];
          }[]
        )[0]!.Weaknesses[0]!.WeaknessName,
      ).toBe("Test CWE Name");
      expect(
        (
          result.data as {
            Weaknesses: { WeaknessName: string; WeaknessDescription: string }[];
          }[]
        )[0]!.Weaknesses[0]!.WeaknessDescription,
      ).toBe("Test CWE Description");
    });

    it("should handle weaknesses with CWE lookup failure", async () => {
      const mockFindingWithWeakness = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        AffectedDependency: "package1",
        AffectedVersion: "1.0.0",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [{ WeaknessId: "CWE-79", OWASPTop10Id: "1345" }],
        OSVMatch: null,
        NVDMatch: null,
        Conflict: false,
      };

      const mockMergedFindingWithWeakness = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        Vulnerability: "CVE-2024-1234",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [{ WeaknessId: "CWE-79", OWASPTop10Id: "1345" }],
        Affected: [
          {
            Sources: ["OSV"],
            AffectedDependency: "package1",
            AffectedVersion: "1.0.0",
            VulnerabilityId: "CVE-2024-1234",
            OSVMatch: null,
            NVDMatch: null,
            Severity: {
              Severity: 7.5,
              ConfidentialityImpact: "HIGH",
              IntegrityImpact: "HIGH",
              AvailabilityImpact: "HIGH",
            },
            Weaknesses: [{ WeaknessId: "CWE-79", OWASPTop10Id: "1345" }],
            Conflict: false,
          },
        ],
        Description: "",
        Conflict: false,
        VLAI: [],
        EPSS: { Score: 0.05, Percentile: 0.1 },
      };

      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        mockFindingWithWeakness,
      ]);
      mockFindingsFilterService.filter.mockReturnValue([
        [mockMergedFindingWithWeakness],
        {},
      ]);
      mockFindingsSortService.sort.mockReturnValue([
        mockMergedFindingWithWeakness,
      ]);
      mockCWERepository.getCWEWithoutFailing.mockResolvedValue(null);

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        undefined,
        undefined,
      );

      expect(
        (
          result.data as {
            Weaknesses: {
              WeaknessName: string;
              WeaknessDescription: string;
              WeaknessExtendedDescription: string;
            }[];
          }[]
        )[0]!.Weaknesses[0]!.WeaknessName,
      ).toBe("");
      expect(
        (
          result.data as {
            Weaknesses: {
              WeaknessName: string;
              WeaknessDescription: string;
              WeaknessExtendedDescription: string;
            }[];
          }[]
        )[0]!.Weaknesses[0]!.WeaknessDescription,
      ).toBe("");
      expect(
        (
          result.data as {
            Weaknesses: {
              WeaknessName: string;
              WeaknessDescription: string;
              WeaknessExtendedDescription: string;
            }[];
          }[]
        )[0]!.Weaknesses[0]!.WeaknessExtendedDescription,
      ).toBe("");
    });

    it("should handle NVD description when OSV is empty", async () => {
      const mockCVEFinding = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        AffectedDependency: "package1",
        AffectedVersion: "1.0.0",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        OSVMatch: null,
        NVDMatch: null,
        Conflict: false,
      };

      const mockMergedCVEFinding = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        Vulnerability: "CVE-2024-1234",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        Affected: [
          {
            Sources: ["OSV"],
            AffectedDependency: "package1",
            AffectedVersion: "1.0.0",
            VulnerabilityId: "CVE-2024-1234",
            OSVMatch: null,
            NVDMatch: null,
            Severity: {
              Severity: 7.5,
              ConfidentialityImpact: "HIGH",
              IntegrityImpact: "HIGH",
              AvailabilityImpact: "HIGH",
            },
            Weaknesses: [],
            Conflict: false,
          },
        ],
        Description: "",
        Conflict: false,
        VLAI: [],
        EPSS: { Score: 0.05, Percentile: 0.1 },
      };

      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        mockCVEFinding,
      ]);
      mockFindingsFilterService.filter.mockReturnValue([
        [mockMergedCVEFinding],
        {},
      ]);
      mockFindingsSortService.sort.mockReturnValue([mockMergedCVEFinding]);
      mockOSVRepository.getVulnByCVEIDWithoutFailing.mockResolvedValue(null);

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        undefined,
        undefined,
      );

      expect((result.data as { Description: string }[])[0]!.Description).toBe(
        "#### .\n\n",
      );
    });

    it("should handle OSV description formatting with capitalization and punctuation", async () => {
      const mockCVEFinding = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        AffectedDependency: "package1",
        AffectedVersion: "1.0.0",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        OSVMatch: null,
        NVDMatch: null,
        Conflict: false,
      };

      const mockMergedCVEFinding = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        Vulnerability: "CVE-2024-1234",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        Affected: [
          {
            Sources: ["OSV"],
            AffectedDependency: "package1",
            AffectedVersion: "1.0.0",
            VulnerabilityId: "CVE-2024-1234",
            OSVMatch: null,
            NVDMatch: null,
            Severity: {
              Severity: 7.5,
              ConfidentialityImpact: "HIGH",
              IntegrityImpact: "HIGH",
              AvailabilityImpact: "HIGH",
            },
            Weaknesses: [],
            Conflict: false,
          },
        ],
        Description: "",
        Conflict: false,
        VLAI: [],
        EPSS: { Score: 0.05, Percentile: 0.1 },
      };

      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        mockCVEFinding,
      ]);
      mockFindingsFilterService.filter.mockReturnValue([
        [mockMergedCVEFinding],
        {},
      ]);
      mockFindingsSortService.sort.mockReturnValue([mockMergedCVEFinding]);
      mockOSVRepository.getVulnByCVEIDWithoutFailing.mockResolvedValue({
        summary: "test osv summary",
        details: "test osv details without period",
      });

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        undefined,
        undefined,
      );

      expect((result.data as { Description: string }[])[0]!.Description).toBe(
        "#### Test osv summary.\n\nTest osv details without period.",
      );
    });

    it("should handle OSV description that ends with backticks", async () => {
      const mockCVEFinding = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        AffectedDependency: "package1",
        AffectedVersion: "1.0.0",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        OSVMatch: null,
        NVDMatch: null,
        Conflict: false,
      };

      const mockMergedCVEFinding = {
        Id: "vuln-1",
        VulnerabilityId: "CVE-2024-1234",
        Vulnerability: "CVE-2024-1234",
        Sources: ["OSV"],
        Severity: {
          Severity: 7.5,
          ConfidentialityImpact: "HIGH",
          IntegrityImpact: "HIGH",
          AvailabilityImpact: "HIGH",
        },
        Weaknesses: [],
        Affected: [
          {
            Sources: ["OSV"],
            AffectedDependency: "package1",
            AffectedVersion: "1.0.0",
            VulnerabilityId: "CVE-2024-1234",
            OSVMatch: null,
            NVDMatch: null,
            Severity: {
              Severity: 7.5,
              ConfidentialityImpact: "HIGH",
              IntegrityImpact: "HIGH",
              AvailabilityImpact: "HIGH",
            },
            Weaknesses: [],
            Conflict: false,
          },
        ],
        Description: "",
        Conflict: false,
        VLAI: [],
        EPSS: { Score: 0.05, Percentile: 0.1 },
      };

      mockFindingsUtilsService.getFindingsData.mockResolvedValue([
        mockCVEFinding,
      ]);
      mockFindingsFilterService.filter.mockReturnValue([
        [mockMergedCVEFinding],
        {},
      ]);
      mockFindingsSortService.sort.mockReturnValue([mockMergedCVEFinding]);
      mockOSVRepository.getVulnByCVEIDWithoutFailing.mockResolvedValue({
        summary: "test summary",
        details: "test details with code ```",
      });

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        undefined,
        undefined,
      );

      expect((result.data as { Description: string }[])[0]!.Description).toBe(
        "#### Test summary.\n\nTest details with code ```",
      );
    });

    it("should handle empty filters array", async () => {
      mockAnalysisResultsService.checkAccess.mockResolvedValue(undefined);
      mockFindingsUtilsService.getFindingsData.mockResolvedValue([]);
      mockFindingsFilterService.filter.mockReturnValue([[], {}]);
      mockFindingsSortService.sort.mockReturnValue([]);

      const result = await service.getVulnerabilities(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
        "default",
        0,
        20,
        "severity",
        "desc",
        "[]",
        undefined,
      );

      expect(result.data).toEqual([]);
      expect(findingsFilterService.filter).toHaveBeenCalledWith([], undefined, [
        "",
      ]);
    });
  });

  describe("cleanOsvDescription", () => {
    it("should clean OSV description by removing unwanted sections", () => {
      const inputDescription =
        "# Title\nThis is the main description.\n# References\nSome references.\n# Other Section\n```\nCode block\n```\n# More\nMore text.";
      const expectedDescription =
        " Title\nThis is the main description.\n\n Other Section\n```\nCode block\n```";

      const result = (service as any).cleanOsvDescription(inputDescription);

      expect(result).toBe(expectedDescription);
    });

    it("should handle description with only code blocks", () => {
      const inputDescription = "# Title\n```\nCode block\n```";
      const expectedDescription = " Title\n```\nCode block\n```";

      const result = (service as any).cleanOsvDescription(inputDescription);

      expect(result).toBe(expectedDescription);
    });

    it("should handle description with trailing newlines", () => {
      const inputDescription = "# Title\nDescription text.\n\n\n";
      const expectedDescription = " Title\nDescription text.";

      const result = (service as any).cleanOsvDescription(inputDescription);

      expect(result).toBe(expectedDescription);
    });

    it("should handle empty description", () => {
      const inputDescription = "";
      const expectedDescription = "";

      const result = (service as any).cleanOsvDescription(inputDescription);

      expect(result).toBe(expectedDescription);
    });

    it("should handle description without headers", () => {
      const inputDescription = "Just plain text without headers.";
      const expectedDescription = "Just plain text without headers.";

      const result = (service as any).cleanOsvDescription(inputDescription);

      expect(result).toBe(expectedDescription);
    });
  });

  describe("getStatus", () => {
    it("should return status with no errors", async () => {
      mockAnalysisResultsService.checkAccess.mockResolvedValue(undefined);
      mockFindingsUtilsService.getVulnsResult.mockResolvedValue(
        mockVulnsOutput,
      );

      const result = await service.getStatus(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
      );

      expect(result).toEqual({
        stage_start: "2024-01-01T00:00:00Z",
        stage_end: "2024-01-01T01:00:00Z",
      });
      expect(analysisResultsService.checkAccess).toHaveBeenCalledWith(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
      );
    });

    it("should return status with errors when private errors exist", async () => {
      const outputWithErrors = {
        ...mockVulnsOutput,
        analysis_info: {
          ...mockVulnsOutput.analysis_info,
          public_errors: ["Public error"],
          private_errors: ["Private error"],
        },
      };

      mockAnalysisResultsService.checkAccess.mockResolvedValue(undefined);
      mockFindingsUtilsService.getVulnsResult.mockResolvedValue(
        outputWithErrors,
      );

      const result = await service.getStatus(
        "org-123",
        "project-123",
        "analysis-123",
        mockUser,
      );

      expect(result).toEqual({
        public_errors: ["Public error"],
        private_errors: ["Private error"],
        stage_start: "2024-01-01T00:00:00Z",
        stage_end: "2024-01-01T01:00:00Z",
      });
    });

    it("should handle access check failure", async () => {
      const accessError = new Error("Access denied");
      mockAnalysisResultsService.checkAccess.mockRejectedValue(accessError);

      await expect(
        service.getStatus("org-123", "project-123", "analysis-123", mockUser),
      ).rejects.toThrow("Access denied");
    });
  });

  describe("getMaliciousPackageAdvisories", () => {
    const advisory = {
      AdvisoryId: "MAL-2024-1",
      AffectedDependency: "evil-pkg",
      AffectedVersion: "1.2.3",
      DirectDependency: false,
    };

    it("returns the advisories of an analysis the user can access", async () => {
      mockFindingsUtilsService.getMaliciousPackageAdvisories.mockResolvedValue([
        advisory,
      ]);

      const result = await service.getMaliciousPackageAdvisories(
        "org-1",
        "project-1",
        "analysis-1",
        mockUser,
        ".",
      );

      expect(result).toEqual([advisory]);
      expect(
        mockFindingsUtilsService.getMaliciousPackageAdvisories,
      ).toHaveBeenCalledWith("analysis-1", ".");
    });

    it("does not read advisories when access is denied", async () => {
      mockFindingsUtilsService.getMaliciousPackageAdvisories.mockClear();
      mockAnalysisResultsService.checkAccess.mockRejectedValueOnce(
        new Error("denied"),
      );

      await expect(
        service.getMaliciousPackageAdvisories(
          "org-1",
          "project-1",
          "analysis-1",
          mockUser,
          ".",
        ),
      ).rejects.toThrow("denied");
      expect(
        mockFindingsUtilsService.getMaliciousPackageAdvisories,
      ).not.toHaveBeenCalled();
    });
  });

  describe("getKnowledgeSnapshot", () => {
    const snapshot = { taken_at: "2026-11-09T12:00:00Z", sources: [] };

    it("returns the snapshot of an analysis the user can access", async () => {
      mockFindingsUtilsService.getKnowledgeSnapshot.mockResolvedValue(snapshot);

      await expect(
        service.getKnowledgeSnapshot(
          "org-1",
          "project-1",
          "analysis-1",
          mockUser,
        ),
      ).resolves.toEqual(snapshot);
      expect(
        mockFindingsUtilsService.getKnowledgeSnapshot,
      ).toHaveBeenCalledWith("analysis-1");
    });

    it("does not read the snapshot when access is denied", async () => {
      mockFindingsUtilsService.getKnowledgeSnapshot.mockClear();
      mockAnalysisResultsService.checkAccess.mockRejectedValueOnce(
        new Error("denied"),
      );

      await expect(
        service.getKnowledgeSnapshot(
          "org-1",
          "project-1",
          "analysis-1",
          mockUser,
        ),
      ).rejects.toThrow("denied");
      expect(
        mockFindingsUtilsService.getKnowledgeSnapshot,
      ).not.toHaveBeenCalled();
    });
  });
});
