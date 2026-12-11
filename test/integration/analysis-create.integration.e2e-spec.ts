import { type DataSource, type EntityManager } from "typeorm";

import { AnalysesRepository } from "../../src/base_modules/analyses/analyses.repository";
import { AnalysesService } from "../../src/base_modules/analyses/analyses.service";
import { Analysis } from "../../src/base_modules/analyses/analysis.entity";
import { InMemoryAnalysisPublisher } from "../../src/base_modules/analyses/analysis-publisher";
import { Analyzer } from "../../src/base_modules/analyzers/analyzer.entity";
import { AnalyzerLanguagesService } from "../../src/base_modules/analyzers/analyzer-languages.service";
import { AnalyzersRepository } from "../../src/base_modules/analyzers/analyzers.repository";
import {
  AuthenticatedUser,
  ROLE,
} from "../../src/base_modules/auth/auth.types";
import { type OrganizationLoggerService } from "../../src/base_modules/organizations/log/organizationLogger.service";
import { OrganizationMemberships } from "../../src/base_modules/organizations/memberships/organization.memberships.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { Organization } from "../../src/base_modules/organizations/organization.entity";
import { type PluginAvailabilityService } from "../../src/base_modules/plugin-availability/plugin-availability.service";
import type { PluginsRepository } from "../../src/base_modules/plugins/plugin.repository";
import {
  IntegrationProvider,
  Project,
} from "../../src/base_modules/projects/project.entity";
import {
  MembershipsRepository,
  OrganizationsRepository,
  ProjectsRepository,
  UsersRepository,
} from "../../src/base_modules/shared/repositories";
import { User } from "../../src/base_modules/users/users.entity";
import { ValidationFailed } from "../../src/types/error.types";
import {
  closeScratchDatabase,
  openScratchDatabase,
} from "../utils/scratch-database";

describe("AnalysesService.create against Postgres", () => {
  let dataSource: DataSource;
  let publisher: InMemoryAnalysisPublisher;
  let service: AnalysesService;
  let orgId: string;
  let projectId: string;
  let analyzerId: string;
  let user: AuthenticatedUser;

  beforeAll(async () => {
    dataSource = await openScratchDatabase("codeclarity_analysis_create_it");
  });

  afterAll(async () => {
    await closeScratchDatabase(dataSource);
  });

  beforeEach(async () => {
    await dataSource.synchronize(true);
    publisher = new InMemoryAnalysisPublisher();
    const unused = undefined as never;
    // Every plugin counts as available; audit log entries are discarded.
    const pluginAvailability = {
      assertAvailable: async () => undefined,
    } as unknown as PluginAvailabilityService;
    const auditLog = {
      addAuditLog: async () => undefined,
      addActorAuditLog: async () => undefined,
    } as unknown as OrganizationLoggerService;
    const analyzers = new AnalyzersRepository(
      dataSource.getRepository(Analyzer),
    );
    // The plugins as they register, with js-checker reading only the JavaScript SBOM.
    const plugins = {
      getAll: async () => [
        { name: "js-sbom", depends_on: [] },
        { name: "vuln-finder", depends_on: ["js-sbom", "php-sbom"] },
        { name: "license-finder", depends_on: ["js-sbom", "php-sbom"] },
        { name: "js-checker", depends_on: ["js-sbom", "vuln-finder"] },
      ],
    } as unknown as PluginsRepository;
    service = new AnalysesService(
      publisher,
      pluginAvailability,
      new MembershipsRepository(
        dataSource.getRepository(OrganizationMemberships),
      ),
      new UsersRepository(dataSource.getRepository(User)),
      new OrganizationsRepository(dataSource.getRepository(Organization)),
      new ProjectsRepository(dataSource.getRepository(Project)),
      analyzers,
      unused,
      unused,
      unused,
      unused,
      new AnalysesRepository(dataSource.getRepository(Analysis)),
      auditLog,
      new AnalyzerLanguagesService(analyzers, plugins),
    );

    const creator = await dataSource.getRepository(User).save({
      email: "runner@example.com",
      password: "x",
      first_name: "Run",
      last_name: "Ner",
      handle: "runner",
      registration_verified: true,
      created_on: new Date(),
      activated: true,
      social: false,
      setup_done: true,
    });
    const org = await dataSource.getRepository(Organization).save({
      name: "Org",
      description: "",
      color_scheme: "1",
      personal: false,
      created_on: new Date(),
      created_by: creator,
    });
    await dataSource.getRepository(OrganizationMemberships).save({
      user: creator,
      organization: org,
      role: MemberRole.ADMIN,
      joined_on: new Date(),
    });
    const project = await dataSource.getRepository(Project).save({
      added_on: new Date(),
      integration_type: "VCS",
      integration_provider: "GITHUB",
      invalid: false,
      downloaded: false,
      default_branch: "main",
      url: "https://github.com/acme/widget",
      name: "acme/widget",
      description: "",
      type: "GITHUB",
      organizations: [org],
      added_by: creator,
    } as unknown as Project);
    const analyzer = await dataSource.getRepository(Analyzer).save({
      name: "JS",
      global: true,
      description: "",
      created_on: new Date(),
      steps: [[{ name: "js-sbom", version: "v0.0.1", config: {} }]],
      supported_languages: ["javascript"],
    } as unknown as Analyzer);

    orgId = org.id;
    projectId = project.id;
    analyzerId = analyzer.id;
    user = new AuthenticatedUser(creator.id, [ROLE.USER], true);
  });

  function body(): Parameters<AnalysesService["create"]>[2] {
    return {
      analyzer_id: analyzerId,
      branch: "main",
      config: {},
      schedule_type: "once",
    };
  }

  it("commits the analysis with the caller's writes, then publishes", async () => {
    let publishedDuringWrites: number | undefined;

    const analysisId = await service.create(orgId, projectId, body(), user, {
      inTransaction: async (manager: EntityManager, id: string) => {
        publishedDuringWrites = publisher.published.length;
        await manager.update(Project, projectId, {
          description: `linked to ${id}`,
        });
      },
    });

    expect(publishedDuringWrites).toBe(0);
    expect(
      await dataSource.getRepository(Analysis).countBy({ id: analysisId }),
    ).toBe(1);
    expect(
      (
        await dataSource
          .getRepository(Project)
          .findOneByOrFail({ id: projectId })
      ).description,
    ).toBe(`linked to ${analysisId}`);
    expect(publisher.published.map((m) => m.analysis_id)).toEqual([analysisId]);
  });

  it("leaves no analysis and publishes nothing when the caller's writes fail", async () => {
    await expect(
      service.create(orgId, projectId, body(), user, {
        inTransaction: () => Promise.reject(new Error("run already ended")),
      }),
    ).rejects.toThrow("run already ended");

    expect(await dataSource.getRepository(Analysis).count()).toBe(0);
    expect(publisher.published).toEqual([]);
  });

  it("starts an analysis whose config still names vulnerability policies, ignoring them", async () => {
    const analysisId = await service.create(
      orgId,
      projectId,
      {
        ...body(),
        config: {
          "vuln-finder": {
            vulnerabilityPolicy: ["00000000-0000-4000-8000-000000000000"],
          },
        },
      },
      user,
    );

    const [row] = await dataSource.query(
      `SELECT config FROM analysis WHERE id = $1`,
      [analysisId],
    );
    expect(row.config).toEqual({
      "js-sbom": { project: `${orgId}/projects/${projectId}/main` },
      "vuln-finder": {},
    });
    expect(publisher.published.map((m) => m.analysis_id)).toEqual([analysisId]);
  });

  it("stores each step with the keys the dispatcher writes", async () => {
    const analysisId = await service.create(orgId, projectId, body(), user);

    const [row] = await dataSource.query(
      `SELECT steps FROM analysis WHERE id = $1`,
      [analysisId],
    );
    expect(row.steps).toEqual([
      [
        {
          Name: "js-sbom",
          Version: "v0.0.1",
          Status: "requested",
          Result: null,
          Config: {},
        },
      ],
    ]);
  });

  it("still returns a committed analysis when publishing fails", async () => {
    publisher.failWith = new Error("ECONNREFUSED");

    const analysisId = await service.create(orgId, projectId, body(), user);

    expect(
      (
        await dataSource
          .getRepository(Analysis)
          .findOneByOrFail({ id: analysisId })
      ).status,
    ).toBe("requested");
  });

  it("plans every plugin of a template-based analyzer, added ones too", async () => {
    const step = (name: string): Record<string, unknown> => ({
      name,
      version: "v1",
      config: {},
    });
    // Saved from the JavaScript template with js-checker added, before the
    // language configuration followed the workflow.
    const analyzer = await dataSource.getRepository(Analyzer).save({
      name: "JS + checker",
      global: false,
      description: "",
      created_on: new Date(),
      steps: [
        [step("js-sbom")],
        [step("vuln-finder"), step("license-finder")],
        [step("js-checker")],
      ],
      supported_languages: ["javascript"],
      language_config: {
        javascript: { plugins: ["js-sbom", "vuln-finder", "license-finder"] },
      },
      organization: { id: orgId },
    } as unknown as Analyzer);

    const analysisId = await service.create(
      orgId,
      projectId,
      { ...body(), analyzer_id: analyzer.id },
      user,
    );

    const analysis = await dataSource
      .getRepository(Analysis)
      .findOneByOrFail({ id: analysisId });
    expect(analysis.steps.map((stage) => stage.map((s) => s.Name))).toEqual([
      ["js-sbom"],
      ["vuln-finder", "license-finder"],
      ["js-checker"],
    ]);
  });

  describe("source folder", () => {
    const COMMIT = "0123456789abcdef0123456789abcdef01234567";
    const other = "00000000-0000-4000-8000-000000000001";

    async function storedConfig(
      id: string,
    ): Promise<Record<string, Record<string, unknown>>> {
      const analysis = await dataSource
        .getRepository(Analysis)
        .findOneByOrFail({ id });
      return analysis.config;
    }

    function create(
      project: unknown,
      overrides: Partial<ReturnType<typeof body>> = {},
    ): Promise<string> {
      const entry = project === undefined ? {} : { project };
      return service.create(
        orgId,
        projectId,
        {
          ...body(),
          config: {
            "js-sbom": { branch: "main", ...entry },
            codeql: { language: "go", ...entry },
          },
          ...overrides,
        },
        user,
      );
    }

    it.each<[string, (org: string, project: string) => unknown]>([
      ["the same folder", (org, project) => `${org}/projects/${project}/main`],
      ["no folder", () => undefined],
      ["an unrelated folder", () => `${other}/projects/${other}/main`],
      ["a folder of another id", (org) => `${org}/projects/${other}/main`],
      ["a longer id", (org, project) => `${org}/projects/${project}-2/main`],
      ["a relative folder", (org) => `${org}/projects/../../${other}`],
      ["only dots", () => ".."],
      ["a full path", () => `/private/${other}/projects/${other}/main`],
      ["another branch", (org, project) => `${org}/projects/${project}/dev`],
      ["a value that is not text", () => ({ folder: ".." })],
    ])("stores the branch folder when sent %s", async (_name, sent) => {
      const config = await storedConfig(await create(sent(orgId, projectId)));

      const project = `${orgId}/projects/${projectId}/main`;
      expect(config).toEqual({
        "js-sbom": { branch: "main", project },
        codeql: { language: "go", project },
      });
    });

    it.each<[string, () => unknown]>([
      ["nothing", () => undefined],
      ["the branch folder", () => `${orgId}/projects/${projectId}/main`],
      ["the commit folder", () => `${orgId}/projects/${projectId}/${COMMIT}`],
      ["an unrelated folder", () => `${other}/projects/${other}/${COMMIT}`],
    ])("stores the commit folder when sent %s", async (_name, sent) => {
      const config = await storedConfig(
        await create(sent(), { commit_hash: COMMIT }),
      );

      const project = `${orgId}/projects/${projectId}/${COMMIT}`;
      expect(config).toEqual({
        "js-sbom": { branch: "main", project },
        codeql: { language: "go", project },
      });
    });

    // The same values as the downloader's revision check
    it.each([
      ["ABCDEF01", "ABCDEF01"],
      ["abcd", "abcd"],
      ["a".repeat(64), "a".repeat(64)],
      ["abc", "main"],
      ["v1.0.0", "main"],
      [" ", "main"],
      [" abcd", "main"],
      ["abcd\n", "main"],
      ["../../x", "main"],
    ])("names the folder of commit %j %s", async (commit_hash, folder) => {
      const config = await storedConfig(
        await create(undefined, { commit_hash }),
      );

      expect(config["js-sbom"]?.["project"]).toBe(
        `${orgId}/projects/${projectId}/${folder}`,
      );
    });

    it("uses the branch folder of an upload that names a commit", async () => {
      await dataSource
        .getRepository(Project)
        .update(projectId, { type: IntegrationProvider.FILE });

      const config = await storedConfig(
        await create(undefined, { commit_hash: COMMIT }),
      );

      expect(config["js-sbom"]?.["project"]).toBe(
        `${orgId}/projects/${projectId}/main`,
      );
    });

    it.each([`../../../${other}/projects/${other}/main`, "..", "a/../../b"])(
      "refuses the branch %s",
      async (branch) => {
        await expect(
          create(undefined, { branch, commit_hash: COMMIT }),
        ).rejects.toBeInstanceOf(ValidationFailed);
        expect(await dataSource.getRepository(Analysis).count()).toBe(0);
      },
    );

    it("corrects a stored folder when the analysis is repeated", async () => {
      const id = await create(undefined);
      await storeFolder(id);

      const repeated = await service.reanalyse(orgId, projectId, user);

      expect((await storedConfig(repeated))["js-sbom"]?.["project"]).toBe(
        `${orgId}/projects/${projectId}/main`,
      );
    });

    it("corrects a stored folder when the schedule is updated", async () => {
      const id = await create(undefined, {
        schedule_type: "daily",
        commit_hash: COMMIT,
      });
      await storeFolder(id);

      await service.updateSchedule(
        orgId,
        projectId,
        id,
        {
          schedule_type: "weekly",
          next_scheduled_run: new Date().toISOString(),
          is_active: true,
        },
        user,
      );

      expect((await storedConfig(id))["js-sbom"]).toEqual({
        branch: "main",
        project: `${orgId}/projects/${projectId}/${COMMIT}`,
      });
    });

    async function storeFolder(id: string): Promise<void> {
      await dataSource.getRepository(Analysis).update(id, {
        config: {
          "js-sbom": {
            branch: "main",
            project: `${other}/projects/${other}/main`,
          },
        },
      });
    }
  });
});
