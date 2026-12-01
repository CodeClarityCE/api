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

interface HoldView {
  id: string;
  project_id: string | null;
  project_name: string | null;
  package: string | null;
  ecosystem: string | null;
  update_group_id: string | null;
  held_version: string;
  bound_kind: string;
  bound_date: string | null;
  reason: string;
  external_url: string | null;
  created_by_name: string | null;
  created_on: string;
}

interface UpdateRow {
  key: string;
  target_kind: string;
  members: { package: string; target_version: string }[];
  projects: { project_id: string; project_name: string }[];
  too_new_note: { version: string; eligible_on: string } | null;
  hold: HoldView | null;
}

describe("Update holds (e2e)", () => {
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
      email: "admin@holds.com",
      firstName: "Ada",
      lastName: "Admin",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
  });

  const updates = async (
    tab: "eligible" | "too_new" | "held",
    token = user.accessToken,
  ): Promise<UpdateRow[]> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/updates?tab=${tab}`,
      token,
    );
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: { rows: UpdateRow[] } }).data.rows;
  };

  const placeHold = async (
    body: Record<string, unknown>,
    token = user.accessToken,
  ): Promise<{ statusCode: number; id?: string; code?: string }> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${user.organization.id}/updates/holds`,
      token,
      {
        package: "lodash",
        ecosystem: "npm",
        held_version: "5.0.0",
        reason: "Breaks our build",
        ...body,
      },
    );
    const json = response.json() as { id?: string; error_code?: string };
    return {
      statusCode: response.statusCode,
      ...(json.id ? { id: json.id } : {}),
      ...(json.error_code ? { code: json.error_code } : {}),
    };
  };

  const liftHold = async (
    id: string,
    token = user.accessToken,
  ): Promise<number> =>
    (
      await testHelper.makeAuthenticatedRequest(
        "DELETE",
        `/org/${user.organization.id}/updates/holds/${id}`,
        token,
      )
    ).statusCode;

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

  // Each row as "package target-version: project, project".
  const summary = (rows: UpdateRow[]): string[] =>
    rows.map(
      (r) =>
        `${r.members[0]!.package} ${r.members[0]!.target_version}: ${r.projects
          .map((p) => p.project_name)
          .join(", ")}`,
    );

  // Adds a version to a package already published.
  const release = async (name: string, version: string, age: string) => {
    await knowledge.query(
      `INSERT INTO version (version, dependencies, dev_dependencies, extra, package_id)
       SELECT $1, '{}', '{}',
         jsonb_build_object('Time', to_char((now() - $3::interval) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
         id
       FROM package WHERE name = $2`,
      [version, name, age],
    );
  };

  // lodash 4.17.15 in "api" and "web"; 4.17.21 and 5.0.0 are eligible.
  const twoProjectsOnLodash = async (): Promise<{
    api: string;
    web: string;
  }> => {
    const api = await projectDeclaring("api", ["lodash@4.17.15"]);
    const web = await projectDeclaring("web", ["lodash@4.17.15"]);
    await seed.store();
    await packages.publish({
      name: "lodash",
      versions: {
        "4.17.15": "60 days",
        "4.17.21": "20 days",
        "5.0.0": "10 days",
      },
    });
    return { api, web };
  };

  it("moves a project's held update to the Held tab with who placed it, when, why and its bound", async () => {
    const { api } = await twoProjectsOnLodash();

    const placed = await placeHold({
      project_id: api,
      external_url: "https://github.com/acme/api/issues/12",
    });
    expect(placed.statusCode).toBe(201);

    expect(summary(await updates("eligible"))).toEqual([
      "lodash 5.0.0: web",
      "lodash 4.17.21: api, web",
    ]);
    const held = await updates("held");
    expect(summary(held)).toEqual(["lodash 5.0.0: api"]);
    expect(held[0]!.hold).toMatchObject({
      id: placed.id,
      project_id: api,
      project_name: "api",
      package: "lodash",
      ecosystem: "npm",
      update_group_id: null,
      held_version: "5.0.0",
      bound_kind: "version",
      bound_date: null,
      reason: "Breaks our build",
      external_url: "https://github.com/acme/api/issues/12",
      created_by_name: "Ada Admin",
    });
    expect(Date.now() - Date.parse(held[0]!.hold!.created_on)).toBeLessThan(
      60_000,
    );
  });

  it("holds an update in every project when no project is named", async () => {
    await twoProjectsOnLodash();

    expect((await placeHold({})).statusCode).toBe(201);

    expect(summary(await updates("eligible"))).toEqual([
      "lodash 4.17.21: api, web",
    ]);
    const held = await updates("held");
    expect(summary(held)).toEqual(["lodash 5.0.0: api, web"]);
    expect(held[0]!.hold).toMatchObject({
      project_id: null,
      project_name: null,
    });
  });

  it("lets a version hold go once a newer patch is published", async () => {
    await twoProjectsOnLodash();
    await placeHold({ held_version: "5.0.0", bound_kind: "version" });

    await release("lodash", "5.0.1", "5 days");

    expect(summary(await updates("eligible"))).toEqual([
      "lodash 5.0.1: api, web",
      "lodash 4.17.21: api, web",
    ]);
    expect(await updates("held")).toEqual([]);
  });

  it("keeps a version hold while the only newer version is too new, noting it, until that version is eligible", async () => {
    await twoProjectsOnLodash();
    await placeHold({ held_version: "5.0.0", bound_kind: "version" });

    await release("lodash", "5.0.1", "1 day");

    const held = await updates("held");
    expect(summary(held)).toEqual(["lodash 5.0.0: api, web"]);
    expect(held[0]!.too_new_note).toMatchObject({ version: "5.0.1" });
    expect(summary(await updates("eligible"))).toEqual([
      "lodash 4.17.21: api, web",
    ]);
    expect(await updates("too_new")).toEqual([]);

    await knowledge.query(
      `UPDATE version SET extra = jsonb_build_object('Time', to_char((now() - interval '3 days') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
       WHERE version = '5.0.1'`,
    );
    expect(await updates("held")).toEqual([]);
    expect(summary(await updates("eligible"))).toEqual([
      "lodash 5.0.1: api, web",
      "lodash 4.17.21: api, web",
    ]);
  });

  it("keeps a major line hold over new patches and lets it go with a new major", async () => {
    await twoProjectsOnLodash();
    await placeHold({ held_version: "5.0.0", bound_kind: "major" });

    await release("lodash", "5.1.0", "5 days");
    expect(summary(await updates("held"))).toEqual(["lodash 5.1.0: api, web"]);
    expect(summary(await updates("eligible"))).toEqual([
      "lodash 4.17.21: api, web",
    ]);

    await release("lodash", "6.0.0", "4 days");
    expect(summary(await updates("eligible"))).toEqual([
      "lodash 6.0.0: api, web",
      "lodash 4.17.21: api, web",
    ]);
    expect(await updates("held")).toEqual([]);
  });

  it("keeps a date hold over newer versions until its date passes", async () => {
    await twoProjectsOnLodash();
    const later = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const { id } = await placeHold({
      held_version: "5.0.0",
      bound_kind: "date",
      bound_date: later.toISOString(),
    });
    await release("lodash", "6.0.0", "4 days");

    const held = await updates("held");
    expect(summary(held)).toEqual(["lodash 6.0.0: api, web"]);
    expect(held[0]!.hold).toMatchObject({
      bound_kind: "date",
      bound_date: later.toISOString(),
    });

    await testHelper
      .getDataSource()
      .query(
        `UPDATE update_hold SET bound_date = now() - interval '1 minute' WHERE id = $1`,
        [id],
      );
    expect(summary(await updates("eligible"))).toEqual([
      "lodash 6.0.0: api, web",
      "lodash 4.17.21: api, web",
    ]);
    expect(await updates("held")).toEqual([]);
  });

  it("moves a held update out of the Too new tab into the Held tab", async () => {
    await twoProjectsOnLodash();
    // Every newer lodash is too new; 4.17.21 becomes eligible first.
    await testHelper
      .getDataSource()
      .query(`UPDATE organization SET minimum_release_age_days = 30`);
    expect(summary(await updates("too_new"))).toEqual([
      "lodash 4.17.21: api, web",
    ]);

    await placeHold({ held_version: "4.17.21" });

    expect(await updates("too_new")).toEqual([]);
    const held = await updates("held");
    expect(summary(held)).toEqual(["lodash 4.17.21: api, web"]);
    expect(held[0]!.hold).toMatchObject({ held_version: "4.17.21" });
  });

  it("prefers a project's own hold over the organization's", async () => {
    const { api } = await twoProjectsOnLodash();
    await placeHold({ reason: "Everywhere" });
    await placeHold({ project_id: api, reason: "Only in api" });

    const held = await updates("held");
    expect(
      held.map((r) => `${summary([r])[0]} (${r.hold!.reason})`).sort(),
    ).toEqual([
      "lodash 5.0.0: api (Only in api)",
      "lodash 5.0.0: web (Everywhere)",
    ]);
  });

  it("lifts a hold, which brings the update back", async () => {
    const { api } = await twoProjectsOnLodash();
    const { id } = await placeHold({ project_id: api });

    expect(await liftHold(id!)).toBe(200);

    expect(await updates("held")).toEqual([]);
    expect(summary(await updates("eligible"))).toEqual([
      "lodash 5.0.0: api, web",
      "lodash 4.17.21: api, web",
    ]);
    expect(await liftHold(id!)).toBe(404);
  });

  it("refuses a hold without a reason, a date hold without a date and a project of another organization", async () => {
    await twoProjectsOnLodash();
    const outsider = await testHelper.createTestUser({
      email: "outsider@holds.com",
      role: MemberRole.ADMIN,
      orgName: "Elsewhere",
    });
    const elsewhere = await new VulnerabilityInstanceFixtures(outsider).project(
      "elsewhere",
    );

    expect(await placeHold({ reason: "" })).toMatchObject({
      statusCode: 400,
      code: "ValidationFailed",
    });
    expect(await placeHold({ reason: "   " })).toMatchObject({
      statusCode: 400,
    });
    const withoutReason = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${user.organization.id}/updates/holds`,
      user.accessToken,
      { package: "lodash", ecosystem: "npm", held_version: "5.0.0" },
    );
    expect(withoutReason.statusCode).toBe(400);
    expect(await placeHold({ bound_kind: "date" })).toMatchObject({
      statusCode: 400,
    });
    expect(
      await placeHold({ external_url: "ftp://example.com/issue" }),
    ).toMatchObject({ statusCode: 400 });
    expect(await placeHold({ project_id: elsewhere })).toMatchObject({
      statusCode: 404,
    });
    expect(await updates("held")).toEqual([]);
  });

  it("lets any member place and lift holds and refuses users outside the organization", async () => {
    await twoProjectsOnLodash();
    const member = await testHelper.createTestUser({
      email: "member@holds.com",
      role: MemberRole.USER,
      organization: user.organization,
    });
    const outsider = await testHelper.createTestUser({
      email: "outsider@holds.com",
      role: MemberRole.ADMIN,
      orgName: "Elsewhere",
    });

    expect((await placeHold({}, outsider.accessToken)).statusCode).toBe(403);
    const { statusCode, id } = await placeHold({}, member.accessToken);
    expect(statusCode).toBe(201);
    expect(await liftHold(id!, outsider.accessToken)).toBe(403);
    expect(await liftHold(id!, member.accessToken)).toBe(200);
  });

  it("writes placing and lifting to the audit log", async () => {
    const { api } = await twoProjectsOnLodash();
    const { id } = await placeHold({ project_id: api });
    await liftHold(id!);

    const [placed] = await auditEntries(user, "UpdateHoldPlaced");
    expect(placed).toMatchObject({
      blame_on_email: "admin@holds.com",
      description:
        "The User placed a hold on npm package lodash 5.0.0 in project api (bound: version). Reason: Breaks our build",
    });
    const [lifted] = await auditEntries(user, "UpdateHoldLifted");
    expect(lifted).toMatchObject({
      blame_on_email: "admin@holds.com",
      description:
        "The User lifted the hold on npm package lodash 5.0.0 in project api (bound: version).",
    });
  });

  it("deletes a project's holds with the project", async () => {
    const { api } = await twoProjectsOnLodash();
    await placeHold({ project_id: api });
    await placeHold({ reason: "Everywhere" });

    const response = await testHelper.makeAuthenticatedRequest(
      "DELETE",
      `/org/${user.organization.id}/projects/${api}`,
      user.accessToken,
    );
    expect(response.statusCode).toBe(200);

    const held = await updates("held");
    expect(held.map((r) => r.hold!.reason)).toEqual(["Everywhere"]);
  });
});
