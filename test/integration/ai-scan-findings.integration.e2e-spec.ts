import {
  Analysis,
  AnalysisStatus,
} from "../../src/base_modules/analyses/analysis.entity";
import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { Project } from "../../src/base_modules/projects/project.entity";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import { AiScanFinding } from "../../src/codeclarity_modules/ai_scans/ai-scan-finding.entity";
import { AiScanHypothesis } from "../../src/codeclarity_modules/ai_scans/ai-scan-hypothesis.entity";
import { AiScanSlice } from "../../src/codeclarity_modules/ai_scans/ai-scan-slice.entity";
import { AiScanSweep } from "../../src/codeclarity_modules/ai_scans/ai-scan-sweep";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

interface FindingSeed {
  key: string;
  verdict?: "accepted" | "refuted" | null;
  file?: string;
  line?: number;
  focus?: string;
  sinkLines?: string[];
  mergedInto?: string;
  flag?: string | null;
  cwe?: string | null;
}

describe("AI scan findings (integration)", () => {
  let admin: TestUser;
  let member: TestUser;
  let projectId: string;
  let base: string;

  const repo = <T extends object>(entity: new () => T) =>
    testHelper.getDataSource().getRepository(entity);

  const request = (
    method: Parameters<typeof testHelper.makeAuthenticatedRequest>[0],
    path: string,
    token = member.accessToken,
    body?: object,
  ) =>
    testHelper.makeAuthenticatedRequest(method, `${base}${path}`, token, body);

  // Seeds a scan with findings, as the AI scan service would write them.
  const seedScan = async (
    findings: FindingSeed[],
    options: { status?: string; createdOn?: Date; commit?: string } = {},
  ): Promise<{ scan: AiScan; ids: Record<string, string> }> => {
    const createdOn = options.createdOn ?? new Date();
    const scan = await repo(AiScan).save({
      organization: { id: admin.organization.id },
      project: { id: projectId },
      created_by: { id: admin.user.id },
      mode: "companion",
      status: options.status ?? "finished",
      source_commit: options.commit ?? "c0ffee",
      created_on: createdOn,
      ended_on: createdOn,
    } as unknown as AiScan);
    const slice = await repo(AiScanSlice).save({
      scan,
      key: "S1",
      kind: "handler",
      title: "POST /login",
      source: "model",
      created_on: createdOn,
    } as unknown as AiScanSlice);
    const ids: Record<string, string> = {};
    let n = 0;
    for (const f of findings) {
      n += 1;
      const hypothesis = await repo(AiScanHypothesis).save({
        scan,
        slice,
        key: `H${n}`,
        focus: f.focus ?? "sql-injection",
        summary: "User input reaches a query",
        status: "iterated",
        created_on: createdOn,
      } as unknown as AiScanHypothesis);
      const line = f.line ?? 42;
      const sink = f.sinkLines ?? [
        "db.query(`SELECT * FROM users WHERE name = '${name}'`);",
      ];
      const saved = await repo(AiScanFinding).save({
        scan,
        hypothesis,
        key: f.key,
        summary: `Summary of ${f.key}`,
        cwe: f.cwe === undefined ? "CWE-89" : f.cwe,
        severity: "high",
        confidence: "medium",
        file: f.file ?? "src/routes/login.ts",
        line,
        verdict: f.verdict === undefined ? "accepted" : f.verdict,
        merged_into: f.mergedInto ? { id: ids[f.mergedInto] } : null,
        detail: {
          explanation: "The name parameter is concatenated into SQL.",
          source_to_sink: [
            {
              file: "src/routes/login.ts",
              line: line - 2,
              note: "req.body.name",
            },
            { file: "src/routes/login.ts", line, note: "db.query" },
          ],
          citations: [
            {
              file: f.file ?? "src/routes/login.ts",
              start_line: line,
              end_line: line + sink.length - 1,
              lines: sink,
              flag: f.flag ?? null,
            },
          ],
          verifier: {
            summary: "The query is built from request input.",
            reason: "A longer reason from the verifier.",
            probe: "V1",
          },
          overlap: [],
          pass: 2,
        },
        created_on: createdOn,
      } as unknown as AiScanFinding);
      ids[f.key] = saved.id;
    }
    return { scan, ids };
  };

  beforeAll(async () => {
    await testHelper.setupTestApp();
  });
  afterAll(async () => {
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    admin = await testHelper.createTestUser({
      email: "admin@ai-scan-findings.test",
      password: "AdminPassword123!",
      firstName: "Ad",
      lastName: "Min",
      orgName: "AI Scan Findings Org",
      role: MemberRole.ADMIN,
    });
    member = await testHelper.createTestUser({
      email: "member@ai-scan-findings.test",
      password: "MemberPassword123!",
      firstName: "Mem",
      lastName: "Ber",
      organization: admin.organization,
      role: MemberRole.USER,
    });
    const created = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${admin.organization.id}/projects`,
      admin.accessToken,
      { name: "scanned", description: "" },
    );
    projectId = created.json().id;
    base = `/org/${admin.organization.id}/projects/${projectId}/ai_scans`;
  });

  describe("finding list", () => {
    it("lists every finding with its verdict, merged ones under their root", async () => {
      const { scan } = await seedScan([
        { key: "F1" },
        { key: "F2", verdict: "refuted" },
        { key: "F3", verdict: null },
        { key: "F4", mergedInto: "F1" },
      ]);

      const res = await request("GET", `/${scan.id}/findings`);

      expect(res.statusCode).toBe(200);
      const data = res.json().data;
      expect(data.findings.map((f: { key: string }) => f.key)).toEqual([
        "F1",
        "F2",
        "F3",
      ]);
      expect(data.findings[0]).toMatchObject({
        key: "F1",
        also: ["F4"],
        summary: "Summary of F1",
        severity: "high",
        confidence: "medium",
        cwe: "CWE-89",
        weakness:
          "Improper Neutralization of Special Elements used in an SQL Command ('SQL Injection')",
        owasp: "A03: Injection",
        file: "src/routes/login.ts",
        line: 42,
        verdict: "accepted",
        unverified: false,
        citation_flags: [],
        review_state: "unreviewed",
      });
      expect(data.findings[1]).toMatchObject({
        verdict: "refuted",
        unverified: false,
      });
      expect(data.findings[2]).toMatchObject({
        verdict: null,
        unverified: true,
      });
    });

    it("names a flagged citation", async () => {
      const { scan } = await seedScan([
        { key: "F1", flag: "quoted lines not found" },
      ]);

      const res = await request("GET", `/${scan.id}/findings`);

      expect(res.json().data.findings[0].citation_flags).toEqual([
        "Citation 1: quoted lines not found",
      ]);
    });

    it("hides another organization's scan", async () => {
      const { scan } = await seedScan([{ key: "F1" }]);
      const other = await testHelper.createTestUser({
        email: "other@ai-scan-findings.test",
        password: "OtherPassword123!",
        orgName: "Other Org",
        role: MemberRole.ADMIN,
      });

      const res = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${other.organization.id}/projects/${projectId}/ai_scans/${scan.id}/findings`,
        other.accessToken,
      );

      expect([403, 404]).toContain(res.statusCode);
    });
  });

  describe("finding page", () => {
    it("shows a finding by its key with how it was found", async () => {
      const { scan, ids } = await seedScan([
        { key: "F1" },
        { key: "F2", mergedInto: "F1" },
      ]);

      const res = await request("GET", `/${scan.id}/findings/F1`);

      expect(res.statusCode).toBe(200);
      expect(res.json().data).toMatchObject({
        id: ids["F1"],
        key: "F1",
        also: ["F2"],
        explanation: "The name parameter is concatenated into SQL.",
        source_to_sink: [
          { file: "src/routes/login.ts", line: 40, note: "req.body.name" },
          { file: "src/routes/login.ts", line: 42, note: "db.query" },
        ],
        citations: [
          {
            file: "src/routes/login.ts",
            start_line: 42,
            end_line: 42,
            lines: ["db.query(`SELECT * FROM users WHERE name = '${name}'`);"],
            flag: null,
          },
        ],
        verifier: {
          summary: "The query is built from request input.",
          reason: "A longer reason from the verifier.",
        },
        how_found: {
          slice: { key: "S1", title: "POST /login" },
          hypothesis: { key: "H1", focus: "sql-injection" },
          pass: 2,
          verifier: "V1",
        },
        reviews: [],
      });
    });

    it("opens the merged finding from any member's key", async () => {
      const { scan, ids } = await seedScan([
        { key: "F1" },
        { key: "F2", mergedInto: "F1" },
      ]);

      const res = await request("GET", `/${scan.id}/findings/F2`);

      expect(res.json().data.id).toBe(ids["F1"]);
    });

    it("returns 404 for a key the scan does not have", async () => {
      const { scan } = await seedScan([{ key: "F1" }]);

      const res = await request("GET", `/${scan.id}/findings/F9`);

      expect(res.statusCode).toBe(404);
    });
  });

  describe("finding review", () => {
    const review = (
      scanId: string,
      key: string,
      body: object,
      token?: string,
    ) => request("POST", `/${scanId}/findings/${key}/reviews`, token, body);
    const inDays = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toISOString();

    it("lets a USER confirm a finding and keeps the history", async () => {
      const { scan } = await seedScan([{ key: "F1" }]);

      const res = await review(scan.id, "F1", {
        state: "confirmed",
        note: "Reproduced",
      });

      expect(res.statusCode).toBe(201);
      const page = (await request("GET", `/${scan.id}/findings/F1`)).json()
        .data;
      expect(page.review_state).toBe("confirmed");
      expect(page.reviews).toEqual([
        expect.objectContaining({
          state: "confirmed",
          note: "Reproduced",
          source: "user",
          author: { id: member.user.id, name: "Mem Ber" },
        }),
      ]);
      const history = await request("GET", `/${scan.id}/findings/F1/reviews`);
      expect(history.json().data).toHaveLength(1);
    });

    it("lets a USER mark a finding fixed, with an optional note", async () => {
      const { scan } = await seedScan([{ key: "F1" }, { key: "F2" }]);

      const res = await review(scan.id, "F1", { state: "fixed" });
      await review(scan.id, "F2", { state: "fixed", note: "Fixed in 4f2a91c" });

      expect(res.statusCode).toBe(201);
      const all = (await request("GET", `/${scan.id}/findings`)).json().data;
      expect(
        all.findings.map((f: { review_state: string }) => f.review_state),
      ).toEqual(["fixed", "fixed"]);
      const page = (await request("GET", `/${scan.id}/findings/F2`)).json()
        .data;
      expect(page.reviews[0]).toMatchObject({
        state: "fixed",
        note: "Fixed in 4f2a91c",
        source: "user",
      });
    });

    it("needs a statement for a false positive and keeps it listed", async () => {
      const { scan } = await seedScan([{ key: "F1" }, { key: "F2" }]);

      const bare = await review(scan.id, "F1", { state: "false_positive" });
      expect(bare.statusCode).toBe(400);

      const res = await review(scan.id, "F1", {
        state: "false_positive",
        note: "Input is a constant",
      });
      expect(res.statusCode).toBe(201);
      const list = (await request("GET", `/${scan.id}/findings`)).json().data;
      expect(
        list.findings.map((f: { key: string; review_state: string }) => [
          f.key,
          f.review_state,
        ]),
      ).toEqual([
        ["F1", "false_positive"],
        ["F2", "unreviewed"],
      ]);
    });

    it("keeps accepted risk for ADMINs, with a statement and an expiry", async () => {
      const { scan } = await seedScan([{ key: "F1" }]);
      const body = {
        state: "accepted_risk",
        note: "Internal tool",
        expires_on: inDays(30),
      };

      expect((await review(scan.id, "F1", body)).statusCode).toBe(403);
      expect(
        (
          await review(
            scan.id,
            "F1",
            { ...body, expires_on: undefined },
            admin.accessToken,
          )
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await review(
            scan.id,
            "F1",
            { ...body, expires_on: inDays(-1) },
            admin.accessToken,
          )
        ).statusCode,
      ).toBe(400);

      const res = await review(scan.id, "F1", body, admin.accessToken);
      expect(res.statusCode).toBe(201);
      const page = (await request("GET", `/${scan.id}/findings/F1`)).json()
        .data;
      expect(page).toMatchObject({ review_state: "accepted_risk" });
      expect(new Date(page.review_expires_on).toISOString()).toBe(
        body.expires_on,
      );
    });

    it("reviews a merged finding through a member's key", async () => {
      const { scan } = await seedScan([
        { key: "F1" },
        { key: "F2", mergedInto: "F1" },
      ]);

      await review(scan.id, "F2", { state: "confirmed" });

      const page = (await request("GET", `/${scan.id}/findings/F1`)).json()
        .data;
      expect(page.review_state).toBe("confirmed");
    });
  });

  describe("sweep", () => {
    const sweep = () => testHelper.getApp().get(AiScanSweep).sweep();

    it("returns a lapsed accepted risk to unreviewed", async () => {
      const { scan, ids } = await seedScan([{ key: "F1" }]);
      await repo(AiScanFinding).update(ids["F1"]!, {
        review_state: "accepted_risk",
        review_expires_on: new Date(Date.now() - 1000),
      } as never);

      await sweep();

      const page = (await request("GET", `/${scan.id}/findings/F1`)).json()
        .data;
      expect(page.review_state).toBe("unreviewed");
      expect(page.review_expires_on).toBeNull();
      expect(page.reviews[0]).toMatchObject({
        state: "unreviewed",
        source: "expiry",
        author: null,
      });
    });

    const day = 86_400_000;

    it("carries an earlier review over to the same finding in a later scan", async () => {
      const earlierOn = new Date(Date.now() - 7 * day);
      const earlier = await seedScan([{ key: "F1" }], { createdOn: earlierOn });
      await request(
        "POST",
        `/${earlier.scan.id}/findings/F1/reviews`,
        undefined,
        {
          state: "false_positive",
          note: "Name is validated upstream",
        },
      );
      // The same sink, moved down by eight lines, and a finding never seen before.
      const later = await seedScan([
        { key: "F1", line: 50 },
        { key: "F2", focus: "path-traversal", file: "src/files.ts" },
      ]);

      await sweep();

      const all = (await request("GET", `/${later.scan.id}/findings`)).json()
        .data;
      expect(all.findings[0]).toMatchObject({
        key: "F1",
        review_state: "false_positive",
        is_new: false,
      });
      expect(new Date(all.findings[0].carried_from_scan_on).getTime()).toBe(
        earlierOn.getTime(),
      );
      expect(all.findings[1]).toMatchObject({
        key: "F2",
        is_new: true,
        review_state: "unreviewed",
      });
      const page = (
        await request("GET", `/${later.scan.id}/findings/F1`)
      ).json().data;
      expect(page.reviews[0]).toMatchObject({
        source: "carry_over",
        state: "false_positive",
        note: "Name is validated upstream",
      });
    });

    it("puts a finding marked fixed back to unreviewed when a later scan finds it again", async () => {
      const earlierOn = new Date(Date.now() - 7 * day);
      const earlier = await seedScan([{ key: "F1" }], { createdOn: earlierOn });
      await request(
        "POST",
        `/${earlier.scan.id}/findings/F1/reviews`,
        undefined,
        { state: "fixed", note: "Fixed in 4f2a91c" },
      );
      const later = await seedScan([{ key: "F1" }]);

      await sweep();

      const row = (await request("GET", `/${later.scan.id}/findings`)).json()
        .data.findings[0];
      expect(row).toMatchObject({
        key: "F1",
        review_state: "unreviewed",
        found_again: true,
        is_new: false,
      });
      expect(new Date(row.carried_from_scan_on).getTime()).toBe(
        earlierOn.getTime(),
      );
      const page = (
        await request("GET", `/${later.scan.id}/findings/F1`)
      ).json().data;
      expect(page.reviews[0]).toMatchObject({
        source: "found_again",
        state: "unreviewed",
        note: "Fixed in 4f2a91c",
        author: { id: member.user.id, name: "Mem Ber" },
      });
      // A third scan does not say found again a second time.
      const third = await seedScan([{ key: "F1" }]);
      await sweep();
      const again = (await request("GET", `/${third.scan.id}/findings`)).json()
        .data.findings[0];
      expect(again).toMatchObject({
        review_state: "unreviewed",
        found_again: false,
      });
    });

    it("keeps the earlier finding's ticket on the same finding in a later scan", async () => {
      const earlier = await seedScan([{ key: "F1" }], {
        createdOn: new Date(Date.now() - 7 * day),
      });
      const made = (
        await request(
          "POST",
          `/${earlier.scan.id}/findings/F1/ticket`,
          undefined,
          {
            description: "## AI scan finding F1",
          },
        )
      ).json().data;
      const later = await seedScan([
        { key: "F1" },
        { key: "F2", focus: "path-traversal", file: "src/files.ts" },
      ]);

      await sweep();

      const page = (
        await request("GET", `/${later.scan.id}/findings/F1`)
      ).json().data;
      expect(page.ticket).toMatchObject({ id: made.ticket_id, status: "OPEN" });
      const other = (
        await request("GET", `/${later.scan.id}/findings/F2`)
      ).json().data;
      expect(other.ticket).toBeNull();
      const ticket = (
        await testHelper.makeAuthenticatedRequest(
          "GET",
          `/org/${admin.organization.id}/tickets/${made.ticket_id}`,
          member.accessToken,
        )
      ).json().data;
      // The ticket links to the finding of the latest scan.
      expect(ticket.ai_finding).toEqual({
        project_id: projectId,
        ai_scan_id: later.scan.id,
        key: "F1",
      });
    });

    it("marks a finding new when its earlier sink lines are gone", async () => {
      await seedScan([{ key: "F1" }], {
        createdOn: new Date(Date.now() - day),
      });
      const later = await seedScan([
        {
          key: "F1",
          sinkLines: [
            "db.query('SELECT * FROM users WHERE name = $1', [name]);",
          ],
        },
      ]);

      await sweep();

      const list = (await request("GET", `/${later.scan.id}/findings`)).json()
        .data;
      expect(list.findings[0]).toMatchObject({
        is_new: true,
        review_state: "unreviewed",
      });
    });

    it("tells the starter once when a scan has ended", async () => {
      const { scan } = await seedScan([
        { key: "F1" },
        { key: "F2", verdict: "refuted" },
      ]);

      await sweep();
      await sweep();

      const res = await testHelper.makeAuthenticatedRequest(
        "GET",
        "/notifications",
        admin.accessToken,
      );
      const finished = res
        .json()
        .data.filter(
          (n: { content_type: string }) =>
            n.content_type === "ai_scan_finished",
        );
      expect(finished).toHaveLength(1);
      expect(finished[0].content).toEqual({
        organization_id: admin.organization.id,
        project_id: projectId,
        ai_scan_id: scan.id,
        status: "finished",
        finding_count: 1,
      });
    });

    it("leaves a running scan alone", async () => {
      const { scan } = await seedScan([{ key: "F1" }], { status: "running" });

      await sweep();

      const list = (await request("GET", `/${scan.id}/findings`)).json().data;
      expect(list.findings[0].is_new).toBeNull();
      const res = await testHelper.makeAuthenticatedRequest(
        "GET",
        "/notifications",
        admin.accessToken,
      );
      expect(res.json().data).toHaveLength(0);
    });
  });

  describe("finding ticket", () => {
    const makeTicket = (scanId: string, key: string, token?: string) =>
      request("POST", `/${scanId}/findings/${key}/ticket`, token, {
        description:
          "## AI scan finding F1: Summary of F1\n\nThe name parameter is concatenated into SQL.",
      });

    it("makes an AI finding ticket from the finding, once", async () => {
      const { scan } = await seedScan([{ key: "F1" }]);

      const first = await makeTicket(scan.id, "F1");
      const second = await makeTicket(scan.id, "F1", admin.accessToken);

      expect(first.statusCode).toBe(201);
      const made = first.json().data;
      expect(made.created).toBe(true);
      expect(second.json().data).toEqual({
        created: false,
        ticket_id: made.ticket_id,
      });
      const ticket = (
        await testHelper.makeAuthenticatedRequest(
          "GET",
          `/org/${admin.organization.id}/tickets/${made.ticket_id}`,
          member.accessToken,
        )
      ).json().data;
      expect(ticket).toMatchObject({
        title: "Summary of F1",
        type: "AI_FINDING",
        status: "OPEN",
        priority: "HIGH",
        severity_class: "HIGH",
        project_id: projectId,
        created_by_id: member.user.id,
        ai_finding: { project_id: projectId, ai_scan_id: scan.id, key: "F1" },
      });
      expect(ticket.description).toContain("concatenated into SQL");
      const page = (await request("GET", `/${scan.id}/findings/F1`)).json()
        .data;
      expect(page.ticket).toEqual({
        id: made.ticket_id,
        title: "Summary of F1",
        status: "OPEN",
      });
    });

    it("makes one ticket for two clicks at once", async () => {
      const { scan } = await seedScan([{ key: "F1" }]);

      const results = await Promise.all([
        makeTicket(scan.id, "F1"),
        makeTicket(scan.id, "F1"),
      ]);

      const ids = new Set(results.map((r) => r.json().data.ticket_id));
      expect(ids.size).toBe(1);
    });

    it("needs a description", async () => {
      const { scan } = await seedScan([{ key: "F1" }]);
      const res = await request(
        "POST",
        `/${scan.id}/findings/F1/ticket`,
        undefined,
        { description: "" },
      );
      expect(res.statusCode).toBe(400);
    });

    it("makes the merged finding's ticket through a member's key", async () => {
      const { scan } = await seedScan([
        { key: "F1" },
        { key: "F2", mergedInto: "F1" },
      ]);
      const made = (await makeTicket(scan.id, "F2")).json().data;
      const page = (await request("GET", `/${scan.id}/findings/F1`)).json()
        .data;
      expect(page.ticket.id).toBe(made.ticket_id);
    });

    it("refuses a user outside the organization", async () => {
      const { scan } = await seedScan([{ key: "F1" }]);
      const outsider = await testHelper.createTestUser({
        email: "outsider@ai-scan-findings.test",
        password: "OutsiderPassword123!",
        firstName: "Out",
        lastName: "Sider",
        orgName: "Other Org",
        role: MemberRole.ADMIN,
      });
      const res = await makeTicket(scan.id, "F1", outsider.accessToken);
      expect([403, 404]).toContain(res.statusCode);
    });
  });

  describe("SARIF export", () => {
    it("exports findings without refuted ones and false positives, with reviews as suppressions", async () => {
      const { scan, ids } = await seedScan([
        { key: "F1" },
        { key: "F2", verdict: "refuted" },
        { key: "F3", file: "src/a.ts" },
        { key: "F4", file: "src/b.ts" },
        {
          key: "F5",
          verdict: null,
          file: "src/c.ts",
          flag: "quoted lines not found",
        },
        { key: "F6", mergedInto: "F1" },
      ]);
      await repo(AiScanFinding).update(ids["F3"]!, {
        review_state: "false_positive",
      } as never);
      await testHelper.makeAuthenticatedRequest(
        "POST",
        `${base}/${scan.id}/findings/F4/reviews`,
        admin.accessToken,
        {
          state: "accepted_risk",
          note: "Behind the VPN",
          expires_on: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        },
      );

      const res = await request("GET", `/${scan.id}/sarif`);

      expect(res.statusCode).toBe(200);
      expect(res.headers["content-disposition"]).toMatch(
        /^attachment; filename=".+\.sarif"$/,
      );
      const sarif = res.json();
      expect(sarif.version).toBe("2.1.0");
      const run = sarif.runs[0];
      expect(run.properties).toMatchObject({ preview: true });
      expect(run.tool.driver.rules).toEqual([
        expect.objectContaining({
          id: "CWE-89",
          name: expect.stringContaining("SQL Injection"),
        }),
      ]);
      const results = run.results as {
        ruleId: string;
        level: string;
        message: { text: string };
        locations: {
          physicalLocation: {
            artifactLocation: { uri: string };
            region: { startLine: number };
          };
        }[];
        suppressions?: {
          kind: string;
          status: string;
          justification: string;
        }[];
        properties: {
          key: string;
          verdict: string | null;
          review_state: string;
        };
      }[];
      expect(results.map((r) => r.properties.key)).toEqual(["F1", "F4", "F5"]);
      expect(results[0]).toMatchObject({
        ruleId: "CWE-89",
        level: "error",
        message: {
          text: "Summary of F1\n\nThe name parameter is concatenated into SQL.",
        },
        relatedLocations: [
          {
            physicalLocation: {
              artifactLocation: { uri: "src/routes/login.ts" },
              region: {
                startLine: 42,
                endLine: 42,
                snippet: {
                  text: "db.query(`SELECT * FROM users WHERE name = '${name}'`);",
                },
              },
            },
          },
        ],
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: "src/routes/login.ts" },
              region: { startLine: 42 },
            },
          },
        ],
      });
      expect(results[0]!.suppressions).toBeUndefined();
      // A quote that failed the citation check is not exported.
      expect(results[2]).not.toHaveProperty("relatedLocations");
      expect(results[1]!.suppressions).toEqual([
        {
          kind: "external",
          status: "accepted",
          justification: "Behind the VPN",
        },
      ]);
      expect(results[2]!.properties.verdict).toBeNull();
    });

    it("leaves fixed findings out", async () => {
      const { scan } = await seedScan([
        { key: "F1" },
        { key: "F2", file: "src/a.ts" },
      ]);
      await request("POST", `/${scan.id}/findings/F2/reviews`, undefined, {
        state: "fixed",
      });
      const sarif = (await request("GET", `/${scan.id}/sarif`)).json();
      expect(
        sarif.runs[0].results.map(
          (r: { properties: { key: string } }) => r.properties.key,
        ),
      ).toEqual(["F1"]);
    });

    it("exports a refuted finding a person confirmed, as the default list shows it", async () => {
      const { scan, ids } = await seedScan([
        { key: "F1", verdict: "refuted" },
        { key: "F2", verdict: "refuted" },
      ]);
      await repo(AiScanFinding).update(ids["F1"]!, {
        review_state: "confirmed",
      } as never);

      const sarif = (await request("GET", `/${scan.id}/sarif`)).json();

      expect(
        sarif.runs[0].results.map(
          (r: { properties: { key: string } }) => r.properties.key,
        ),
      ).toEqual(["F1"]);
    });
  });

  describe("scan list and page", () => {
    it("counts each scan's listed and new findings", async () => {
      const { scan, ids } = await seedScan([
        { key: "F1" },
        { key: "F2" },
        { key: "F3", verdict: "refuted" },
      ]);
      await repo(AiScanFinding).update(ids["F2"]!, { is_new: true });

      const res = await request("GET", "");

      expect(res.json().data).toEqual([
        expect.objectContaining({
          id: scan.id,
          finding_count: 2,
          new_finding_count: 1,
        }),
      ]);
      expect(res.json().data[0]).not.toHaveProperty("source_sha256");
    });

    it("links locations at the scanned commit and names the latest analysis commit", async () => {
      await repo(Project).update(projectId, {
        integration_provider: "GITHUB",
        url: "https://github.com/acme/shop",
      } as never);
      const analysis = await repo(Analysis).save({
        created_on: new Date(),
        config: {},
        stage: 0,
        status: AnalysisStatus.COMPLETED,
        steps: [],
        branch: "main",
        commit_hash: "beef42",
        project: { id: projectId },
        organization: { id: admin.organization.id },
      } as unknown as Analysis);
      const { scan } = await seedScan([{ key: "F1" }], { commit: "c0ffee" });
      await repo(AiScan).update(scan.id, {
        analysis: { id: analysis.id },
      });

      const res = await request("GET", `/${scan.id}`);

      expect(res.json().data).toMatchObject({
        id: scan.id,
        source_commit: "c0ffee",
        analysis_id: analysis.id,
        latest_analysis_commit: "beef42",
        link_base: "https://github.com/acme/shop/blob/c0ffee/",
      });
    });

    it("knows no latest commit when the latest analysis stored an empty one", async () => {
      await repo(Analysis).save({
        created_on: new Date(),
        config: {},
        stage: 0,
        status: AnalysisStatus.COMPLETED,
        steps: [],
        branch: "main",
        commit_hash: "",
        project: { id: projectId },
        organization: { id: admin.organization.id },
      } as unknown as Analysis);
      const { scan } = await seedScan([{ key: "F1" }], { commit: "c0ffee" });

      const res = await request("GET", `/${scan.id}`);

      expect(res.json().data).toMatchObject({
        source_commit: "c0ffee",
        latest_analysis_commit: null,
      });
    });

    it("has no links for an uploaded project", async () => {
      const { scan } = await seedScan([{ key: "F1" }]);

      const res = await request("GET", `/${scan.id}`);

      expect(res.json().data).toMatchObject({
        link_base: null,
        latest_analysis_commit: null,
      });
    });
  });
});
