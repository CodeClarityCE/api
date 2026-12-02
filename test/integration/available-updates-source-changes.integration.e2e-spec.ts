import { DataSource } from "typeorm";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { testHelper, type TestUser } from "../utils/integration-test-helper";
import {
  KnowledgePackageFixtures,
  type PackageFixture,
} from "../utils/knowledge-package-fixtures";
import {
  createRunDatabase,
  dropRunDatabase,
  runDatabaseName,
} from "../utils/run-database";
import { VulnerabilityInstanceFixtures } from "../utils/vulnerability-instance-fixtures";

interface MemberRow {
  package: string;
  resolved_versions: string[];
  target_version: string;
  changelog_url: string | null;
  source_changes: { url: string; host: string; built_from: string } | null;
  published_changes_command: string | null;
}

interface UpdateRow {
  kind: string;
  target_kind: string;
  members: MemberRow[];
}

const OLD_SHA = "1111111aaaaaaabbbbbbbcccccccdddddddeeeee";
const NEW_SHA = "2222222aaaaaaabbbbbbbcccccccdddddddeeeee";

// An npm version published `age` ago from a commit, when `gitHead` is given.
const npmVersion = (age: string, gitHead?: string) => ({
  age,
  extra: gitHead === undefined ? {} : { git_head: gitHead },
});

describe("Available updates source and published changes (e2e)", () => {
  let user: TestUser;
  let seed: VulnerabilityInstanceFixtures;
  let packages: KnowledgePackageFixtures;
  let knowledge: DataSource;
  const knowledgeDb = runDatabaseName("knowledge");

  beforeAll(async () => {
    await createRunDatabase(knowledgeDb);
    knowledge = new DataSource({
      type: "postgres",
      host: process.env["PG_DB_HOST"] ?? "localhost",
      port: Number(process.env["PG_DB_PORT"] ?? 5432),
      username: process.env["PG_DB_USER"] ?? "postgres",
      password: process.env["PG_DB_PASSWORD"] ?? "",
      database: knowledgeDb,
      entities: ["src/codeclarity_modules/knowledge/**/*.entity.ts"],
      synchronize: true,
      extra: { max: 2 },
    });
    await knowledge.initialize();
    packages = new KnowledgePackageFixtures(knowledge);
    process.env["KNOWLEDGE_TEST_DB_NAME"] = knowledgeDb;
    await testHelper.setupTestApp();
  });

  afterAll(async () => {
    await testHelper.teardownTestApp();
    delete process.env["KNOWLEDGE_TEST_DB_NAME"];
    if (knowledge?.isInitialized) await knowledge.destroy();
    await dropRunDatabase(knowledgeDb);
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    await packages.clear();
    user = await testHelper.createTestUser({
      email: "admin@updates-source-changes.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
  });

  // A project whose root workspace declares these `name@version` packages.
  const projectDeclaring = async (
    name: string,
    topLevel: string[],
  ): Promise<void> => {
    const projectId = await seed.project(name);
    await seed.analysis({
      projectId,
      workspaces: { ".": { findings: [], topLevel } },
    });
  };

  const updates = async (): Promise<UpdateRow[]> => {
    await seed.store();
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/updates`,
      user.accessToken,
    );
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: { rows: UpdateRow[] } }).data.rows;
  };

  // The only member of the only row.
  const onlyMember = async (fixture: PackageFixture): Promise<MemberRow> => {
    await packages.publish(fixture);
    const rows = await updates();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.members).toHaveLength(1);
    return rows[0]!.members[0]!;
  };

  it("compares the commits both versions were published from", async () => {
    await projectDeclaring("web", ["left-pad@1.2.0"]);
    const member = await onlyMember({
      name: "left-pad",
      source: "git+https://github.com/left-pad/left-pad.git",
      versions: {
        "1.2.0": npmVersion("90 days", OLD_SHA),
        "1.3.0": npmVersion("20 days", NEW_SHA),
      },
    });

    expect(member.source_changes).toEqual({
      url: `https://github.com/left-pad/left-pad/compare/${OLD_SHA}...${NEW_SHA}`,
      host: "github",
      built_from: "commits",
    });
  });

  it("falls back to tags when a version's commit is unknown", async () => {
    await projectDeclaring("web", ["left-pad@1.2.0"]);
    const member = await onlyMember({
      name: "left-pad",
      source: "git+https://github.com/left-pad/left-pad.git",
      versions: {
        "1.2.0": npmVersion("90 days"),
        "1.3.0": npmVersion("20 days", NEW_SHA),
      },
    });

    expect(member.source_changes).toEqual({
      url: "https://github.com/left-pad/left-pad/compare/v1.2.0...v1.3.0",
      host: "github",
      built_from: "tags",
    });
  });

  it("gives no source changes without a source repository", async () => {
    await projectDeclaring("web", ["left-pad@1.2.0"]);
    const member = await onlyMember({
      name: "left-pad",
      homepage: "https://left-pad.example.org",
      versions: {
        "1.2.0": npmVersion("90 days", OLD_SHA),
        "1.3.0": npmVersion("20 days", NEW_SHA),
      },
    });

    expect(member.source_changes).toBeNull();
    expect(member.changelog_url).toBe("https://left-pad.example.org");
  });

  it("uses GitLab's compare path for a GitLab repository", async () => {
    await projectDeclaring("web", ["left-pad@1.2.0"]);
    const member = await onlyMember({
      name: "left-pad",
      source: "https://gitlab.com/group/sub/left-pad.git",
      versions: {
        "1.2.0": npmVersion("90 days", OLD_SHA),
        "1.3.0": npmVersion("20 days", NEW_SHA),
      },
    });

    expect(member.source_changes).toEqual({
      url: `https://gitlab.com/group/sub/left-pad/-/compare/${OLD_SHA}...${NEW_SHA}`,
      host: "gitlab",
      built_from: "commits",
    });
  });

  it("compares from the oldest version installed across projects", async () => {
    await projectDeclaring("web", ["left-pad@1.2.5"]);
    await projectDeclaring("api", ["left-pad@1.2.0"]);
    const member = await onlyMember({
      name: "left-pad",
      source: "git+https://github.com/left-pad/left-pad.git",
      versions: {
        "1.2.0": npmVersion("90 days"),
        "1.2.5": npmVersion("60 days"),
        "1.3.0": npmVersion("20 days"),
      },
    });

    expect(member.resolved_versions).toEqual(["1.2.0", "1.2.5"]);
    expect(member.source_changes?.url).toBe(
      "https://github.com/left-pad/left-pad/compare/v1.2.0...v1.3.0",
    );
    expect(member.published_changes_command).toBe(
      "npm diff --diff=left-pad@1.2.0 --diff=left-pad@1.3.0",
    );
  });

  it("gives each member of an update group its own compare", async () => {
    const created = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${user.organization.id}/updates/groups`,
      user.accessToken,
      { name: "Vitest", patterns: ["vitest", "@vitest/*"] },
    );
    expect(created.statusCode).toBe(201);
    await projectDeclaring("web", ["vitest@1.2.0", "@vitest/ui@1.2.0"]);
    await packages.publish({
      name: "vitest",
      source: "git+https://github.com/vitest-dev/vitest.git",
      versions: {
        "1.2.0": npmVersion("90 days", OLD_SHA),
        "1.3.0": npmVersion("20 days", NEW_SHA),
      },
    });
    await packages.publish({
      name: "@vitest/ui",
      source: "git+https://github.com/vitest-dev/vitest.git",
      versions: {
        "1.2.0": npmVersion("90 days"),
        "1.3.0": npmVersion("20 days"),
      },
    });

    const rows = await updates();

    expect(rows).toHaveLength(1);
    expect(rows[0]!.kind).toBe("group");
    expect(
      rows[0]!.members.map((m) => [
        m.package,
        m.source_changes?.url,
        m.published_changes_command,
      ]),
    ).toEqual([
      [
        "@vitest/ui",
        "https://github.com/vitest-dev/vitest/compare/v1.2.0...v1.3.0",
        "npm diff --diff=@vitest/ui@1.2.0 --diff=@vitest/ui@1.3.0",
      ],
      [
        "vitest",
        `https://github.com/vitest-dev/vitest/compare/${OLD_SHA}...${NEW_SHA}`,
        "npm diff --diff=vitest@1.2.0 --diff=vitest@1.3.0",
      ],
    ]);
  });

  it("compares Packagist source references and offers no published changes command", async () => {
    const projectId = await seed.project("shop");
    await seed.analysis({
      projectId,
      sbomPlugin: "php-sbom",
      workspaces: {
        ".": {
          findings: [],
          topLevel: ["monolog/monolog@2.9.1"],
          constraints: { "monolog/monolog": "~2.9" },
        },
      },
    });
    const reference = (sha: string) => ({
      source: {
        type: "git",
        url: "https://github.com/Seldaek/monolog.git",
        reference: sha,
      },
    });
    const member = await onlyMember({
      name: "monolog/monolog",
      ecosystem: "packagist",
      source: "https://github.com/Seldaek/monolog.git",
      versions: {
        "2.9.1": { age: "90 days", extra: reference(OLD_SHA) },
        "2.10.0": { age: "20 days", extra: reference(NEW_SHA) },
      },
    });

    expect(member.source_changes).toEqual({
      url: `https://github.com/Seldaek/monolog/compare/${OLD_SHA}...${NEW_SHA}`,
      host: "github",
      built_from: "commits",
    });
    expect(member.published_changes_command).toBeNull();
  });
});
