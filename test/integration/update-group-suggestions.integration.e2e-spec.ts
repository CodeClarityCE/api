import { DataSource } from "typeorm";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { auditEntries } from "../utils/audit-log";
import { testHelper, type TestUser } from "../utils/integration-test-helper";
import { KnowledgePackageFixtures } from "../utils/knowledge-package-fixtures";
import {
  createRunDatabase,
  dropRunDatabase,
  runDatabaseName,
} from "../utils/run-database";
import { VulnerabilityInstanceFixtures } from "../utils/vulnerability-instance-fixtures";

interface Suggestion {
  key: string;
  source: string;
  name: string;
  patterns: string[];
  packages: string[];
}

describe("Update group suggestions (e2e)", () => {
  let admin: TestUser;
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
    admin = await testHelper.createTestUser({
      email: "admin@suggestions.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(admin);
  });

  const groupsUrl = (orgId = admin.organization.id): string =>
    `/org/${orgId}/updates/groups`;

  const request = async (
    method: "GET" | "POST",
    url: string,
    body?: Record<string, unknown>,
    token = admin.accessToken,
  ): Promise<{ statusCode: number; json: Record<string, unknown> }> => {
    const response = await testHelper.makeAuthenticatedRequest(
      method,
      url,
      token,
      body,
    );
    return {
      statusCode: response.statusCode,
      json: (response.body ? response.json() : {}) as Record<string, unknown>,
    };
  };

  const suggestions = async (user: TestUser = admin): Promise<Suggestion[]> => {
    const listed = await request(
      "GET",
      `${groupsUrl(user.organization.id)}/suggestions`,
      undefined,
      user.accessToken,
    );
    expect(listed.statusCode).toBe(200);
    return listed.json["data"] as Suggestion[];
  };

  // Each suggestion as "name: patterns | packages".
  const summary = (list: Suggestion[]): string[] =>
    list.map(
      (s) => `${s.name}: ${s.patterns.join(" ")} | ${s.packages.join(" ")}`,
    );

  // Analysed projects declaring the given prod dependencies in their root workspace.
  const declare = async (projects: Record<string, string[]>): Promise<void> => {
    for (const [name, topLevel] of Object.entries(projects)) {
      const projectId = await seed.project(name);
      await seed.analysis({
        projectId,
        workspaces: { ".": { findings: [], topLevel } },
      });
    }
    await seed.store();
  };

  it("suggests a group for packages the projects declare that share an npm scope", async () => {
    await declare({
      web: ["@babel/core@7.20.0", "@babel/preset-env@7.20.0", "lodash@4.17.15"],
      api: ["@babel/core@7.20.0", "@babel/cli@7.20.0", "@types/node@20.0.0"],
    });

    expect(summary(await suggestions())).toEqual([
      "@babel: @babel/* | @babel/cli @babel/core @babel/preset-env",
    ]);
  });

  it("suggests a group for packages whose knowledge data names the same source repository", async () => {
    await declare({
      web: ["vue@3.4.0", "vue-router@4.2.0", "@vue/compiler-sfc@3.4.0"],
    });
    const core = "git+https://github.com/vuejs/core.git";
    await packages.publish({
      name: "vue",
      source: core,
      versions: { "3.4.0": "90 days" },
    });
    await packages.publish({
      name: "@vue/compiler-sfc",
      source: "https://github.com/vuejs/core/tree/main/packages/compiler-sfc",
      versions: { "3.4.0": "90 days" },
    });
    await packages.publish({
      name: "vue-router",
      source: "https://github.com/vuejs/router",
      versions: { "4.2.0": "90 days" },
    });

    const listed = await suggestions();

    expect(summary(listed)).toEqual([
      "core: @vue/compiler-sfc vue | @vue/compiler-sfc vue",
    ]);
    expect(listed[0]).toMatchObject({
      key: "repository:https://github.com/vuejs/core",
      source: "repository",
    });
  });

  it("leaves out packages a group already claims", async () => {
    await declare({
      web: [
        "@babel/core@7.20.0",
        "@babel/preset-env@7.20.0",
        "@babel/cli@7.20.0",
        "@nestjs/core@10.0.0",
        "@nestjs/common@10.0.0",
      ],
    });
    const created = await request("POST", groupsUrl(), {
      name: "Babel core",
      patterns: ["@babel/core"],
    });
    expect(created.statusCode).toBe(201);
    await request("POST", groupsUrl(), {
      name: "Nest",
      patterns: ["@nestjs/*"],
    });

    expect(summary(await suggestions())).toEqual([
      "@babel: @babel/cli @babel/preset-env | @babel/cli @babel/preset-env",
    ]);
  });

  it("accepts a suggestion, edited or not, as a group through the groups route", async () => {
    await declare({
      web: [
        "@babel/core@7.20.0",
        "@babel/preset-env@7.20.0",
        "@nestjs/core@10.0.0",
        "@nestjs/common@10.0.0",
      ],
    });
    const [babel, nest] = await suggestions();
    expect([babel!.name, nest!.name]).toEqual(["@babel", "@nestjs"]);

    const accepted = await request("POST", groupsUrl(), {
      name: babel!.name,
      patterns: babel!.patterns,
    });
    expect(accepted.statusCode).toBe(201);
    const edited = await request("POST", groupsUrl(), {
      name: "NestJS",
      patterns: ["@nestjs/core", "@nestjs/common"],
    });
    expect(edited.statusCode).toBe(201);

    expect(await suggestions()).toEqual([]);
    const groups = await request("GET", groupsUrl());
    expect(
      (groups.json["data"] as { name: string; patterns: string[] }[]).map(
        (g) => `${g.name}: ${g.patterns.join(" ")}`,
      ),
    ).toEqual(["@babel: @babel/*", "NestJS: @nestjs/core @nestjs/common"]);
  });

  it("remembers a dismissal for the organization and writes it to the audit log", async () => {
    await declare({
      web: [
        "@babel/core@7.20.0",
        "@babel/preset-env@7.20.0",
        "@nestjs/core@10.0.0",
        "@nestjs/common@10.0.0",
      ],
    });
    const other = await testHelper.createTestUser({
      email: "other@elsewhere.com",
      role: MemberRole.ADMIN,
    });
    const otherSeed = new VulnerabilityInstanceFixtures(other);
    const otherProject = await otherSeed.project("site");
    await otherSeed.analysis({
      projectId: otherProject,
      workspaces: {
        ".": {
          findings: [],
          topLevel: ["@babel/core@7.20.0", "@babel/cli@7.20.0"],
        },
      },
    });
    await otherSeed.store();

    const dismissUrl = `${groupsUrl()}/suggestions/dismissals`;
    expect(
      (await request("POST", dismissUrl, { key: "scope:@babel" })).statusCode,
    ).toBe(201);
    expect(
      (await request("POST", dismissUrl, { key: "scope:@babel" })).statusCode,
    ).toBe(201);

    expect((await suggestions()).map((s) => s.key)).toEqual(["scope:@nestjs"]);
    expect((await suggestions(other)).map((s) => s.key)).toEqual([
      "scope:@babel",
    ]);
    const entries = await auditEntries(admin, "UpdateGroupSuggestionDismissed");
    expect(entries.map((e) => e.description)).toEqual([
      "The User dismissed the update group suggestion scope:@babel.",
    ]);
    expect(
      (await request("POST", dismissUrl, { key: "not a key" })).statusCode,
    ).toBe(400);
  });

  it("lets only admins read and dismiss suggestions", async () => {
    await declare({ web: ["@babel/core@7.20.0", "@babel/cli@7.20.0"] });
    const member = await testHelper.createTestUser({
      email: "member@suggestions.com",
      organization: admin.organization,
      role: MemberRole.USER,
    });
    const outsider = await testHelper.createTestUser({
      email: "outsider@suggestions.com",
      role: MemberRole.ADMIN,
    });

    for (const token of [member.accessToken, outsider.accessToken]) {
      const listed = await request(
        "GET",
        `${groupsUrl()}/suggestions`,
        undefined,
        token,
      );
      expect(listed.statusCode).toBe(403);
      const dismissed = await request(
        "POST",
        `${groupsUrl()}/suggestions/dismissals`,
        { key: "scope:@babel" },
        token,
      );
      expect(dismissed.statusCode).toBe(403);
    }
    expect((await suggestions()).map((s) => s.key)).toEqual(["scope:@babel"]);
  });
});
