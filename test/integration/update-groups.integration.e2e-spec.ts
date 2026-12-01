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

interface UpdateGroup {
  id: string;
  name: string;
  patterns: string[];
  created_by_name: string | null;
  created_on: string;
  updated_on: string;
}

interface UpdateRow {
  key: string;
  kind: string;
  update_group_id: string | null;
  update_group_name: string | null;
  target_kind: string;
  members: {
    package: string;
    ecosystem: string;
    resolved_versions: string[];
    target_version: string;
  }[];
  eligible_on: string;
  done_count: number;
  total_count: number;
  projects: {
    project_name: string;
    workspaces: { workspace: string; command: string | null }[];
  }[];
  hold: {
    id: string;
    update_group_id: string | null;
    update_group_name: string | null;
    package: string | null;
    held_version: string | null;
    held_versions: { package: string; ecosystem: string; version: string }[];
    project_name: string | null;
  } | null;
}

const DAY = 24 * 60 * 60 * 1000;

describe("Update groups (e2e)", () => {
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
      email: "admin@groups.com",
      firstName: "Ada",
      lastName: "Admin",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(admin);
  });

  const groupsUrl = (): string =>
    `/org/${admin.organization.id}/updates/groups`;

  const request = async (
    method: "GET" | "POST" | "PATCH" | "DELETE",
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

  const createGroup = async (
    name: string,
    patterns: string[],
    token = admin.accessToken,
  ): Promise<string> => {
    const created = await request(
      "POST",
      groupsUrl(),
      { name, patterns },
      token,
    );
    expect(created.statusCode).toBe(201);
    return created.json["id"] as string;
  };

  const listGroups = async (): Promise<UpdateGroup[]> => {
    const listed = await request("GET", groupsUrl());
    expect(listed.statusCode).toBe(200);
    return listed.json["data"] as UpdateGroup[];
  };

  const updates = async (
    tab: "eligible" | "too_new" | "held",
  ): Promise<UpdateRow[]> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${admin.organization.id}/updates?tab=${tab}`,
      admin.accessToken,
    );
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: { rows: UpdateRow[] } }).data.rows;
  };

  const placeHold = async (
    body: Record<string, unknown>,
  ): Promise<{ statusCode: number; json: Record<string, unknown> }> =>
    request("POST", `/org/${admin.organization.id}/updates/holds`, {
      reason: "Breaks our lint config",
      ...body,
    });

  // Each row as "name kind: package@target, package@target".
  const summary = (rows: UpdateRow[]): string[] =>
    rows.map(
      (r) =>
        `${r.update_group_name ?? r.members[0]!.package} ${r.target_kind}: ${r.members
          .map((m) => `${m.package}@${m.target_version}`)
          .join(", ")}`,
    );

  // One analysed project declaring the given prod dependencies in its root workspace.
  const projectDeclaring = async (
    name: string,
    topLevel: string[],
  ): Promise<string> => {
    const projectId = await seed.project(name);
    await seed.analysis({
      projectId,
      workspaces: { ".": { findings: [], topLevel } },
    });
    return projectId;
  };

  // "web" declares eslint, two eslint plugins and lodash; versions published days ago as given.
  const lintingProject = async (
    plugin: { react?: string } = {},
  ): Promise<string> => {
    const web = await projectDeclaring("web", [
      "eslint@8.50.0",
      "eslint-plugin-react@7.30.0",
      "@typescript-eslint/parser@6.0.0",
      "lodash@4.17.15",
    ]);
    await seed.store();
    await packages.publish({
      name: "eslint",
      versions: {
        "8.50.0": "100 days",
        "8.57.0": "10 days",
        "9.0.0": "5 days",
      },
    });
    await packages.publish({
      name: "eslint-plugin-react",
      versions: { "7.30.0": "100 days", "7.33.0": plugin.react ?? "8 days" },
    });
    await packages.publish({
      name: "@typescript-eslint/parser",
      versions: { "6.0.0": "100 days", "6.21.0": "6 days", "7.0.0": "3 days" },
    });
    await packages.publish({
      name: "lodash",
      versions: { "4.17.15": "60 days", "4.17.21": "20 days" },
    });
    return web;
  };

  const LINTING = ["eslint*", "@typescript-eslint/*"];

  describe("rows", () => {
    it("shows a group's packages as one row per target kind, each member with its own versions", async () => {
      await lintingProject();
      const id = await createGroup("Linting", LINTING);

      const rows = await updates("eligible");

      expect(summary(rows)).toEqual([
        "Linting latest: @typescript-eslint/parser@7.0.0, eslint@9.0.0",
        "Linting same_major: @typescript-eslint/parser@6.21.0, eslint@8.57.0, eslint-plugin-react@7.33.0",
        "lodash same_major: lodash@4.17.21",
      ]);
      const [latest, sameMajor] = rows;
      expect(latest).toMatchObject({
        kind: "group",
        update_group_id: id,
        update_group_name: "Linting",
        done_count: 0,
        total_count: 1,
      });
      expect(sameMajor!.members.map((m) => m.resolved_versions)).toEqual([
        ["6.0.0"],
        ["8.50.0"],
        ["7.30.0"],
      ]);
      expect(
        sameMajor!.projects[0]!.workspaces.map((w) => w.command).sort(),
      ).toEqual([
        "npm install @typescript-eslint/parser@^6.21.0",
        "npm install eslint-plugin-react@^7.33.0",
        "npm install eslint@^8.57.0",
      ]);
      expect(rows[2]).toMatchObject({
        kind: "package",
        update_group_id: null,
        update_group_name: null,
      });
    });

    it("dates a group row by its latest member's eligibility", async () => {
      await lintingProject();
      await createGroup("Linting", LINTING);

      const [latest, sameMajor] = await updates("eligible");

      // parser 7.0.0 (3 days old) and parser 6.21.0 (6 days old) pass two days later.
      expect(Date.parse(latest!.eligible_on)).toBeCloseTo(
        Date.now() - 1 * DAY,
        -5,
      );
      expect(Date.parse(sameMajor!.eligible_on)).toBeCloseTo(
        Date.now() - 4 * DAY,
        -5,
      );
    });

    it("keeps the whole group in Too new while one member is still too new", async () => {
      await lintingProject({ react: "1 day" });
      await createGroup("Linting", LINTING);

      expect(summary(await updates("eligible"))).toEqual([
        "Linting latest: @typescript-eslint/parser@7.0.0, eslint@9.0.0",
        "lodash same_major: lodash@4.17.21",
      ]);
      const tooNew = await updates("too_new");
      expect(summary(tooNew)).toEqual([
        "Linting same_major: @typescript-eslint/parser@6.21.0, eslint@8.57.0, eslint-plugin-react@7.33.0",
      ]);
      // eslint-plugin-react 7.33.0 passes the two days tomorrow.
      expect(Date.parse(tooNew[0]!.eligible_on)).toBeCloseTo(
        Date.now() + 1 * DAY,
        -5,
      );
    });
  });

  describe("per ecosystem", () => {
    // "web" declares the npm monolog-js, "shop" the Packagist monolog/monolog.
    const loggingProjects = async (): Promise<void> => {
      await projectDeclaring("web", ["monolog-js@1.0.0"]);
      const shop = await seed.project("shop");
      await seed.analysis({
        projectId: shop,
        sbomPlugin: "php-sbom",
        workspaces: {
          ".": { findings: [], topLevel: ["monolog/monolog@2.9.1"] },
        },
      });
      await seed.store();
      await packages.publish({
        name: "monolog-js",
        versions: { "1.0.0": "100 days", "1.1.0": "10 days" },
      });
      await packages.publish({
        name: "monolog/monolog",
        ecosystem: "packagist",
        versions: { "2.9.1": "100 days", "2.10.0": "10 days" },
      });
    };

    it("gives a group matching packages in two ecosystems one row per ecosystem", async () => {
      await loggingProjects();
      await createGroup("Logging", ["monolog*"]);

      const rows = await updates("eligible");

      expect(summary(rows).sort()).toEqual([
        "Logging same_major: monolog-js@1.1.0",
        "Logging same_major: monolog/monolog@2.10.0",
      ]);
      expect(
        rows.map((r) => r.members.map((m) => m.ecosystem).join()).sort(),
      ).toEqual(["npm", "packagist"]);
      expect(new Set(rows.map((r) => r.key)).size).toBe(2);
    });

    it("names the ecosystem of the package an overlapping group would claim", async () => {
      await loggingProjects();
      await createGroup("Logging", ["monolog*"]);

      const overlapping = await request("POST", groupsUrl(), {
        name: "PHP logging",
        patterns: ["monolog/*"],
      });

      expect(overlapping).toMatchObject({
        statusCode: 409,
        json: {
          error_code: "UpdateGroupOverlap",
          package_name: "monolog/monolog",
          ecosystem: "packagist",
          group_name: "Logging",
        },
      });
      expect(overlapping.json["error_message"]).toBe(
        "The packagist package monolog/monolog is already in the update group Logging.",
      );
    });
  });

  describe("management", () => {
    it("lists, edits and deletes groups", async () => {
      const id = await createGroup("Linting", ["eslint*"]);

      expect(await listGroups()).toMatchObject([
        {
          id,
          name: "Linting",
          patterns: ["eslint*"],
          created_by_name: "Ada Admin",
        },
      ]);

      const edited = await request("PATCH", `${groupsUrl()}/${id}`, {
        name: "Lint",
        patterns: ["eslint*", "@typescript-eslint/*"],
      });
      expect(edited.statusCode).toBe(200);
      expect(await listGroups()).toMatchObject([
        { id, name: "Lint", patterns: ["eslint*", "@typescript-eslint/*"] },
      ]);

      expect((await request("DELETE", `${groupsUrl()}/${id}`)).statusCode).toBe(
        200,
      );
      expect(await listGroups()).toEqual([]);
      expect((await request("DELETE", `${groupsUrl()}/${id}`)).statusCode).toBe(
        404,
      );
    });

    it("refuses a group whose patterns claim a package another group claims, naming both", async () => {
      await lintingProject();
      const lint = await createGroup("Linting", ["eslint", "eslint-plugin-*"]);
      const types = await createGroup("Types", ["@typescript-eslint/*"]);

      const overlapping = await request("POST", groupsUrl(), {
        name: "Everything eslint",
        patterns: ["*eslint*"],
      });
      expect(overlapping.statusCode).toBe(409);
      expect(overlapping.json).toMatchObject({
        error_code: "UpdateGroupOverlap",
        package_name: "@typescript-eslint/parser",
        group_name: "Types",
      });
      expect(overlapping.json["error_message"]).toContain("eslint");

      const editedIntoOverlap = await request(
        "PATCH",
        `${groupsUrl()}/${types}`,
        {
          name: "Types",
          patterns: ["@typescript-eslint/*", "eslint"],
        },
      );
      expect(editedIntoOverlap).toMatchObject({
        statusCode: 409,
        json: {
          error_code: "UpdateGroupOverlap",
          package_name: "eslint",
          group_name: "Linting",
        },
      });

      // A group may keep claiming its own packages when edited.
      const renamed = await request("PATCH", `${groupsUrl()}/${lint}`, {
        name: "Lint",
        patterns: ["eslint", "eslint-plugin-*"],
      });
      expect(renamed.statusCode).toBe(200);
    });

    it("refuses a second group with the same name and invalid patterns", async () => {
      await createGroup("Linting", ["eslint*"]);

      expect(
        await request("POST", groupsUrl(), {
          name: "Linting",
          patterns: ["prettier"],
        }),
      ).toMatchObject({
        statusCode: 409,
        json: { error_code: "UpdateGroupNameTaken" },
      });
      expect(
        (await request("POST", groupsUrl(), { name: "Empty", patterns: [] }))
          .statusCode,
      ).toBe(400);
      expect(
        (await request("POST", groupsUrl(), { name: " ", patterns: ["x"] }))
          .statusCode,
      ).toBe(400);
      expect(
        (await request("POST", groupsUrl(), { name: "Blank", patterns: [""] }))
          .statusCode,
      ).toBe(400);
    });

    it("lets only admins manage groups", async () => {
      const id = await createGroup("Linting", ["eslint*"]);
      const member = await testHelper.createTestUser({
        email: "member@groups.com",
        role: MemberRole.USER,
        organization: admin.organization,
      });
      const token = member.accessToken;

      expect(
        (await request("GET", groupsUrl(), undefined, token)).statusCode,
      ).toBe(403);
      expect(
        (
          await request(
            "POST",
            groupsUrl(),
            { name: "Mine", patterns: ["jest*"] },
            token,
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await request(
            "PATCH",
            `${groupsUrl()}/${id}`,
            { name: "Mine", patterns: ["jest*"] },
            token,
          )
        ).statusCode,
      ).toBe(403);
      expect(
        (await request("DELETE", `${groupsUrl()}/${id}`, undefined, token))
          .statusCode,
      ).toBe(403);
      expect(await listGroups()).toHaveLength(1);
    });

    it("writes group changes to the audit log", async () => {
      const id = await createGroup("Linting", ["eslint*"]);
      await request("PATCH", `${groupsUrl()}/${id}`, {
        name: "Lint",
        patterns: ["eslint*", "@typescript-eslint/*"],
      });
      await request("DELETE", `${groupsUrl()}/${id}`);

      expect(await auditEntries(admin, "UpdateGroupCreated")).toMatchObject([
        {
          blame_on_email: "admin@groups.com",
          description: "The User created the update group Linting (eslint*).",
        },
      ]);
      expect(await auditEntries(admin, "UpdateGroupEdited")).toMatchObject([
        {
          description:
            "The User edited the update group Linting, now Lint (eslint*, @typescript-eslint/*).",
        },
      ]);
      expect(await auditEntries(admin, "UpdateGroupDeleted")).toMatchObject([
        { description: "The User deleted the update group Lint." },
      ]);
    });
  });

  describe("holds", () => {
    it("holds a whole group, which moves its row to the Held tab", async () => {
      await lintingProject();
      const id = await createGroup("Linting", LINTING);

      const placed = await placeHold({
        update_group_id: id,
        held_versions: [
          {
            package: "@typescript-eslint/parser",
            ecosystem: "npm",
            version: "7.0.0",
          },
          { package: "eslint", ecosystem: "npm", version: "9.0.0" },
        ],
      });
      expect(placed.statusCode).toBe(201);

      expect(summary(await updates("eligible"))).toEqual([
        "Linting same_major: @typescript-eslint/parser@6.21.0, eslint@8.57.0, eslint-plugin-react@7.33.0",
        "lodash same_major: lodash@4.17.21",
      ]);
      const held = await updates("held");
      expect(summary(held)).toEqual([
        "Linting latest: @typescript-eslint/parser@7.0.0, eslint@9.0.0",
      ]);
      expect(held[0]!.hold).toMatchObject({
        id: placed.json["id"],
        update_group_id: id,
        update_group_name: "Linting",
        package: null,
        held_version: null,
        held_versions: [
          {
            package: "@typescript-eslint/parser",
            ecosystem: "npm",
            version: "7.0.0",
          },
          { package: "eslint", ecosystem: "npm", version: "9.0.0" },
        ],
      });

      const [placedEntry] = await auditEntries(admin, "UpdateHoldPlaced");
      expect(placedEntry!.description).toBe(
        "The User placed a hold on update group Linting (@typescript-eslint/parser 7.0.0, eslint 9.0.0) in every project (bound: version). Reason: Breaks our lint config",
      );
    });

    it("lets a group version hold go once a member gets a newer target", async () => {
      await lintingProject();
      const id = await createGroup("Linting", LINTING);
      await placeHold({
        update_group_id: id,
        held_versions: [
          {
            package: "@typescript-eslint/parser",
            ecosystem: "npm",
            version: "7.0.0",
          },
          { package: "eslint", ecosystem: "npm", version: "9.0.0" },
        ],
      });

      await knowledge.query(
        `INSERT INTO version (version, dependencies, dev_dependencies, extra, package_id)
         SELECT '9.1.0', '{}', '{}',
           jsonb_build_object('Time', to_char((now() - interval '4 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
           id
         FROM package WHERE name = 'eslint'`,
      );

      expect(await updates("held")).toEqual([]);
      expect(summary(await updates("eligible"))[0]).toBe(
        "Linting latest: @typescript-eslint/parser@7.0.0, eslint@9.1.0",
      );
    });

    it("holds a group in one project with a major line bound", async () => {
      const web = await lintingProject();
      const api = await projectDeclaring("api", ["eslint@8.50.0"]);
      await seed.store();
      const id = await createGroup("Linting", LINTING);

      expect(
        (
          await placeHold({
            update_group_id: id,
            project_id: api,
            bound_kind: "major",
            held_versions: [
              { package: "eslint", ecosystem: "npm", version: "8.57.0" },
            ],
          })
        ).statusCode,
      ).toBe(201);

      const held = await updates("held");
      expect(summary(held)).toEqual(["Linting same_major: eslint@8.57.0"]);
      expect(held[0]!.projects.map((p) => p.project_name)).toEqual(["api"]);
      const sameMajor = (await updates("eligible")).find(
        (r) => r.target_kind === "same_major" && r.kind === "group",
      );
      expect(sameMajor!.projects.map((p) => p.project_name)).toEqual(["web"]);
      expect(web).toBeTruthy();
    });

    it("refuses a hold on one member of a group", async () => {
      await lintingProject();
      await createGroup("Linting", LINTING);

      const refused = await placeHold({
        package: "eslint-plugin-react",
        ecosystem: "npm",
        held_version: "7.33.0",
      });
      expect(refused).toMatchObject({
        statusCode: 409,
        json: { error_code: "UpdateGroupMemberHold", group_name: "Linting" },
      });
      expect(refused.json["error_message"]).toContain("out of the group");
      expect(
        (
          await placeHold({
            package: "lodash",
            ecosystem: "npm",
            held_version: "4.17.21",
          })
        ).statusCode,
      ).toBe(201);
    });

    it("refuses a hold naming both or neither of a package and a group, or another organization's group", async () => {
      await lintingProject();
      const id = await createGroup("Linting", LINTING);
      const outsider = await testHelper.createTestUser({
        email: "outsider@groups.com",
        role: MemberRole.ADMIN,
        orgName: "Elsewhere",
      });
      const created = await testHelper.makeAuthenticatedRequest(
        "POST",
        `/org/${outsider.organization.id}/updates/groups`,
        outsider.accessToken,
        { name: "Theirs", patterns: ["jest*"] },
      );
      const theirs = (created.json() as { id: string }).id;
      const versions = [
        { package: "eslint", ecosystem: "npm", version: "9.0.0" },
      ];

      expect(
        (
          await placeHold({
            update_group_id: id,
            package: "eslint",
            ecosystem: "npm",
            held_version: "9.0.0",
            held_versions: versions,
          })
        ).statusCode,
      ).toBe(400);
      expect((await placeHold({})).statusCode).toBe(400);
      expect((await placeHold({ update_group_id: id })).statusCode).toBe(400);
      expect(
        (await placeHold({ update_group_id: theirs, held_versions: versions }))
          .statusCode,
      ).toBe(404);
    });

    it("deletes a group's holds with the group", async () => {
      await lintingProject();
      const id = await createGroup("Linting", LINTING);
      await placeHold({
        update_group_id: id,
        held_versions: [
          {
            package: "@typescript-eslint/parser",
            ecosystem: "npm",
            version: "7.0.0",
          },
          { package: "eslint", ecosystem: "npm", version: "9.0.0" },
        ],
        bound_kind: "major",
      });
      expect(await updates("held")).toHaveLength(1);

      await request("DELETE", `${groupsUrl()}/${id}`);

      expect(await updates("held")).toEqual([]);
      expect(summary(await updates("eligible"))).toContain(
        "eslint latest: eslint@9.0.0",
      );
    });
  });
});
