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

interface AvailableUpdate {
  target_kind: string;
  members: { package: string; target_version: string; published_on: string }[];
  eligible_on: string;
  too_new_note: { version: string; eligible_on: string } | null;
  projects: { project_id: string; project_name: string }[];
}

interface UpdatesList {
  rows: AvailableUpdate[];
  too_new_count: number;
  too_new_eligible_on: string | null;
}

const DAY = 24 * 60 * 60 * 1000;

describe("Available updates: minimum release age (e2e)", () => {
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
      email: "admin@release-age.com",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(user);
  });

  const updates = async (query = ""): Promise<AvailableUpdate[]> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/updates${query}`,
      user.accessToken,
    );
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: { rows: AvailableUpdate[] } }).data.rows;
  };

  const list = async (query = ""): Promise<UpdatesList> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${user.organization.id}/updates${query}`,
      user.accessToken,
    );
    expect(response.statusCode).toBe(200);
    return (response.json() as { data: UpdatesList }).data;
  };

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

  const orgSettings = (body: unknown, token = user.accessToken) =>
    testHelper.makeAuthenticatedRequest(
      "PATCH",
      `/org/${user.organization.id}/settings`,
      token,
      body,
    );

  const projectSettings = (
    projectId: string,
    body: unknown,
    token = user.accessToken,
  ) =>
    testHelper.makeAuthenticatedRequest(
      "PATCH",
      `/org/${user.organization.id}/projects/${projectId}/settings`,
      token,
      body,
    );

  // Each row as [package, target kind, target version].
  const targets = (rows: AvailableUpdate[]): string[][] =>
    rows.map((r) => [
      r.members[0]!.package,
      r.target_kind,
      r.members[0]!.target_version,
    ]);

  // Days from now to a date, rounded.
  const daysFromNow = (date: string): number =>
    Math.round((Date.parse(date) - Date.now()) / DAY);

  describe("Too new tab", () => {
    it("lists packages whose newer versions are all too new, with the date each becomes eligible", async () => {
      await projectDeclaring("api", ["express@4.18.0", "lodash@4.17.15"]);
      await seed.store();
      await packages.publish({
        name: "express",
        versions: {
          "4.18.0": "60 days",
          "4.18.1": "1 day",
          "4.18.2": "12 hours",
        },
      });
      await packages.publish({
        name: "lodash",
        versions: { "4.17.15": "60 days", "4.17.21": "10 days" },
      });

      expect(targets(await updates())).toEqual([
        ["lodash", "same_major", "4.17.21"],
      ]);

      const tooNew = await updates("?tab=too_new");
      expect(targets(tooNew)).toEqual([["express", "same_major", "4.18.1"]]);
      // 4.18.1 was published a day ago and waits two.
      expect(daysFromNow(tooNew[0]!.eligible_on)).toBe(1);
      expect(tooNew[0]!.too_new_note?.version).toBe("4.18.2");
      expect(tooNew[0]!.projects.map((p) => p.project_name)).toEqual(["api"]);
    });

    it("lists the soonest eligible first", async () => {
      await projectDeclaring("api", ["a@1.0.0", "b@1.0.0"]);
      await seed.store();
      await packages.publish({
        name: "a",
        versions: { "1.0.0": "60 days", "1.0.1": "12 hours" },
      });
      await packages.publish({
        name: "b",
        versions: { "1.0.0": "60 days", "1.0.1": "36 hours" },
      });

      expect(targets(await updates("?tab=too_new"))).toEqual([
        ["b", "same_major", "1.0.1"],
        ["a", "same_major", "1.0.1"],
      ]);
    });
  });

  describe("too-new summary on the eligible list", () => {
    it("counts the too-new tab's rows and names the soonest date one becomes eligible", async () => {
      await projectDeclaring("api", ["a@1.0.0", "b@1.0.0", "c@1.0.0"]);
      await seed.store();
      await packages.publish({
        name: "a",
        versions: { "1.0.0": "60 days", "1.0.1": "12 hours" },
      });
      await packages.publish({
        name: "b",
        versions: { "1.0.0": "60 days", "1.0.1": "36 hours" },
      });
      await packages.publish({
        name: "c",
        versions: { "1.0.0": "60 days", "1.0.1": "10 days" },
      });

      const eligible = await list();
      const tooNew = await updates("?tab=too_new");
      expect(targets(eligible.rows)).toEqual([["c", "same_major", "1.0.1"]]);
      expect(eligible.too_new_count).toBe(2);
      expect(tooNew).toHaveLength(2);
      // b was published 36 hours ago and waits two days: eligible in about half a day.
      expect(eligible.too_new_eligible_on).toBe(tooNew[0]!.eligible_on);
      expect(tooNew[0]!.members[0]!.package).toBe("b");
    });

    it("counts only the filtered project's too-new rows", async () => {
      const api = await projectDeclaring("api", ["a@1.0.0"]);
      await projectDeclaring("web", ["a@1.0.0", "b@1.0.0"]);
      await seed.store();
      await packages.publish({
        name: "a",
        versions: { "1.0.0": "60 days", "1.0.1": "36 hours" },
      });
      await packages.publish({
        name: "b",
        versions: { "1.0.0": "60 days", "1.0.1": "12 hours" },
      });

      expect((await list()).too_new_count).toBe(2);
      const filtered = await list(`?project_id=${api}`);
      const tooNew = await updates(`?tab=too_new&project_id=${api}`);
      expect(targets(tooNew)).toEqual([["a", "same_major", "1.0.1"]]);
      expect(filtered.too_new_count).toBe(1);
      expect(filtered.too_new_eligible_on).toBe(tooNew[0]!.eligible_on);
    });

    it("is zero and null when nothing is too new", async () => {
      await projectDeclaring("api", ["lodash@4.17.15"]);
      await seed.store();
      await packages.publish({
        name: "lodash",
        versions: { "4.17.15": "60 days", "4.17.21": "10 days" },
      });

      const eligible = await list();
      expect(eligible.rows).toHaveLength(1);
      expect(eligible.too_new_count).toBe(0);
      expect(eligible.too_new_eligible_on).toBeNull();
    });
  });

  describe("too-new note on eligible rows", () => {
    it("notes the newest version above the target that is still too new", async () => {
      await projectDeclaring("api", ["typescript@5.4.0"]);
      await seed.store();
      await packages.publish({
        name: "typescript",
        versions: {
          "5.4.0": "60 days",
          "5.4.5": "10 days",
          "5.5.0": "1 day",
          "5.5.1": "12 hours",
          "6.0.0": "20 days",
          "6.0.1": "12 hours",
          "7.0.0": "1 day",
        },
      });

      const rows = await updates();
      expect(targets(rows)).toEqual([
        ["typescript", "same_major", "5.4.5"],
        ["typescript", "latest", "6.0.0"],
      ]);
      const [sameMajor, latest] = rows;
      // The same-major row notes only its own major when a later major has a row.
      expect(sameMajor!.too_new_note?.version).toBe("5.5.1");
      expect(latest!.too_new_note?.version).toBe("7.0.0");
      expect(daysFromNow(latest!.too_new_note!.eligible_on)).toBe(1);
    });

    it("notes a too-new later major on the same-major row when there is no latest row", async () => {
      await projectDeclaring("api", ["vue@3.4.0"]);
      await seed.store();
      await packages.publish({
        name: "vue",
        versions: { "3.4.0": "60 days", "3.4.1": "10 days", "4.0.0": "1 day" },
      });

      const [row] = await updates();
      expect(row!.members[0]!.target_version).toBe("3.4.1");
      expect(row!.too_new_note?.version).toBe("4.0.0");
    });

    it("has no note when nothing above the target is too new", async () => {
      await projectDeclaring("api", ["vue@3.4.0"]);
      await seed.store();
      await packages.publish({
        name: "vue",
        versions: { "3.4.0": "60 days", "3.4.1": "10 days" },
      });

      expect((await updates())[0]!.too_new_note).toBeNull();
    });
  });

  describe("organization minimum release age", () => {
    it("lets an admin set it, 0 included, and writes it to the audit log", async () => {
      await projectDeclaring("api", ["express@4.18.0"]);
      await seed.store();
      await packages.publish({
        name: "express",
        versions: { "4.18.0": "60 days", "4.18.1": "1 hour" },
      });
      expect(await updates()).toEqual([]);

      expect(
        (await orgSettings({ minimum_release_age_days: 0 })).statusCode,
      ).toBe(200);

      expect(targets(await updates())).toEqual([
        ["express", "same_major", "4.18.1"],
      ]);
      const org = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${user.organization.id}`,
        user.accessToken,
      );
      expect(org.json().data.minimum_release_age_days).toBe(0);
      const entries = await auditEntries(
        user,
        "OrganizationMinimumReleaseAgeChanged",
      );
      expect(entries).toHaveLength(1);
      expect(entries[0]!.description).toContain("from 2 to 0 days");
      expect(entries[0]!.blame_on_email).toBe("admin@release-age.com");
    });

    it("writes no audit entry when the age stays the same or another setting changes", async () => {
      await orgSettings({ minimum_release_age_days: 2 });
      await orgSettings({ freshness_threshold_days: 30 });

      expect(
        await auditEntries(user, "OrganizationMinimumReleaseAgeChanged"),
      ).toEqual([]);
    });

    it.each([[-1], [366], [1.5], ["3"], [null]])(
      "refuses %p",
      async (value) => {
        expect(
          (await orgSettings({ minimum_release_age_days: value })).statusCode,
        ).toBe(400);
      },
    );

    it("refuses members who are not admins", async () => {
      const member = await testHelper.createTestUser({
        email: "member@release-age.com",
        role: MemberRole.USER,
        organization: user.organization,
      });

      expect(
        (await orgSettings({ minimum_release_age_days: 0 }, member.accessToken))
          .statusCode,
      ).toBe(403);
      expect(
        await auditEntries(user, "OrganizationMinimumReleaseAgeChanged"),
      ).toEqual([]);
    });
  });

  describe("project minimum release age override", () => {
    it("applies the override instead of the organization's age, longer or 0", async () => {
      const api = await projectDeclaring("api", ["express@4.18.0"]);
      const web = await projectDeclaring("web", ["express@4.18.0"]);
      const tools = await projectDeclaring("tools", ["express@4.18.0"]);
      await seed.store();
      await packages.publish({
        name: "express",
        versions: {
          "4.18.0": "60 days",
          "4.18.1": "5 days",
          "4.18.2": "1 hour",
        },
      });

      expect(
        (await projectSettings(web, { minimum_release_age_days: 10 }))
          .statusCode,
      ).toBe(200);
      expect(
        (await projectSettings(tools, { minimum_release_age_days: 0 }))
          .statusCode,
      ).toBe(200);

      const rows = await updates();
      const projectsOf = (version: string) =>
        rows
          .find((r) => r.members[0]!.target_version === version)
          ?.projects.map((p) => p.project_name);
      expect(targets(rows)).toEqual([
        ["express", "same_major", "4.18.2"],
        ["express", "same_major", "4.18.1"],
      ]);
      expect(projectsOf("4.18.1")).toEqual(["api"]);
      expect(projectsOf("4.18.2")).toEqual(["tools"]);
      const tooNew = await updates("?tab=too_new");
      expect(targets(tooNew)).toEqual([["express", "same_major", "4.18.1"]]);
      expect(tooNew[0]!.projects.map((p) => p.project_id)).toEqual([web]);
      expect(daysFromNow(tooNew[0]!.eligible_on)).toBe(5);

      // Clearing the override falls back to the organization's age.
      expect(
        (await projectSettings(web, { minimum_release_age_days: null }))
          .statusCode,
      ).toBe(200);
      const project = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${user.organization.id}/projects/${web}`,
        user.accessToken,
      );
      expect(project.json().data.minimum_release_age_days).toBeNull();
      const cleared = await updates();
      expect(
        cleared
          .find((r) => r.members[0]!.target_version === "4.18.1")
          ?.projects.map((p) => p.project_id),
      ).toEqual([api, web]);
    });

    it("writes each change to the audit log", async () => {
      const api = await seed.project("api");

      await projectSettings(api, { minimum_release_age_days: 7 });
      await projectSettings(api, { minimum_release_age_days: 7 });
      await projectSettings(api, { minimum_release_age_days: null });

      const entries = await auditEntries(
        user,
        "ProjectMinimumReleaseAgeChanged",
      );
      expect(entries.map((e) => e.description)).toEqual([
        expect.stringContaining("from 7 days to the organization's age"),
        expect.stringContaining("from the organization's age to 7 days"),
      ]);
      expect(entries[0]!.description).toContain("api");
    });

    it("refuses members who are not admins and projects of other organizations", async () => {
      const api = await seed.project("api");
      const member = await testHelper.createTestUser({
        email: "member@release-age.com",
        role: MemberRole.USER,
        organization: user.organization,
      });
      const outsider = await testHelper.createTestUser({
        email: "outsider@release-age.com",
        role: MemberRole.ADMIN,
        orgName: "Elsewhere",
      });

      expect(
        (
          await projectSettings(
            api,
            { minimum_release_age_days: 1 },
            member.accessToken,
          )
        ).statusCode,
      ).toBe(403);
      const foreign = await testHelper.makeAuthenticatedRequest(
        "PATCH",
        `/org/${outsider.organization.id}/projects/${api}/settings`,
        outsider.accessToken,
        { minimum_release_age_days: 1 },
      );
      expect([403, 404]).toContain(foreign.statusCode);
      expect(
        await auditEntries(user, "ProjectMinimumReleaseAgeChanged"),
      ).toEqual([]);
    });

    it.each([[-1], [366], [2.5], ["3"]])("refuses %p", async (value) => {
      const api = await seed.project("api");
      expect(
        (await projectSettings(api, { minimum_release_age_days: value }))
          .statusCode,
      ).toBe(400);
    });
  });
});
