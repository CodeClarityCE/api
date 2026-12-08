import { readFileSync } from "fs";
import { join } from "path";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import { AiScanFinding } from "../../src/codeclarity_modules/ai_scans/ai-scan-finding.entity";
import { AiScanFindingReview } from "../../src/codeclarity_modules/ai_scans/ai-scan-finding-review.entity";
import { AiScanHypothesis } from "../../src/codeclarity_modules/ai_scans/ai-scan-hypothesis.entity";
import { AiScanSlice } from "../../src/codeclarity_modules/ai_scans/ai-scan-slice.entity";
import { AiScanSweep } from "../../src/codeclarity_modules/ai_scans/ai-scan-sweep";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

/** One finding row as the AI scan service wrote it, ids replaced by keys. */
interface ServiceRow {
  key: string;
  merged_into: string | null;
  summary: string | null;
  cwe: string | null;
  severity: string | null;
  confidence: string | null;
  file: string | null;
  line: number | null;
  verdict: string | null;
  review_state: string;
  focus: string;
  detail: Record<string, unknown>;
}

// Same JSON as service-ai-scan's testdata/finding-rows.json: the fixture scan's rows, written by
// its Postgres test. Copy it again when that file changes.
const ROWS: ServiceRow[] = JSON.parse(
  readFileSync(join(__dirname, "fixtures/ai-scan-finding-rows.json"), "utf8"),
);

describe("AI scan finding rows written by the service (integration)", () => {
  let admin: TestUser;
  let projectId: string;
  let base: string;

  const repo = <T extends object>(entity: new () => T) =>
    testHelper.getDataSource().getRepository(entity);
  const get = (path: string) =>
    testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}${path}`,
      admin.accessToken,
    );
  const keys = (items: { key: string }[]) => items.map((i) => i.key);

  // Stores the rows under a new scan; reviewed: false keeps every finding unreviewed.
  const seed = async (createdOn: Date, reviewed: boolean): Promise<AiScan> => {
    const scan = await repo(AiScan).save({
      organization: { id: admin.organization.id },
      project: { id: projectId },
      created_by: { id: admin.user.id },
      mode: reviewed ? "companion" : "unattended",
      status: "finished",
      source_commit: "c0ffee",
      created_on: createdOn,
      ended_on: createdOn,
    } as unknown as AiScan);
    const slice = await repo(AiScanSlice).save({
      scan,
      key: "S1",
      kind: "handler",
      title: "Routes",
      source: "model",
      created_on: createdOn,
    } as unknown as AiScanSlice);
    const ids: Record<string, string> = {};
    for (const [i, row] of ROWS.entries()) {
      const hypothesis = await repo(AiScanHypothesis).save({
        scan,
        slice,
        key: `H${i + 1}`,
        focus: row.focus,
        status: "stopped",
        created_on: createdOn,
      } as unknown as AiScanHypothesis);
      const { key, summary, cwe, severity, confidence, file, line, verdict } =
        row;
      const saved = await repo(AiScanFinding).save({
        scan,
        hypothesis,
        key,
        summary,
        cwe,
        severity,
        confidence,
        file,
        line,
        verdict,
        detail: row.detail,
        review_state: reviewed ? row.review_state : "unreviewed",
        merged_into: row.merged_into ? { id: ids[row.merged_into] } : null,
        created_on: createdOn,
      } as unknown as AiScanFinding);
      ids[key] = saved.id;
      if (reviewed && row.review_state !== "unreviewed") {
        await repo(AiScanFindingReview).save({
          finding: { id: saved.id },
          state: row.review_state,
          note:
            row.review_state === "false_positive"
              ? "rejected at the findings checkpoint"
              : null,
          author: { id: admin.user.id },
          source: "checkpoint",
          created_on: createdOn,
        } as unknown as AiScanFindingReview);
      }
    }
    return scan;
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
      email: "admin@ai-scan-service-rows.test",
      password: "AdminPassword123!",
      firstName: "Ad",
      lastName: "Min",
      orgName: "AI Scan Service Rows Org",
      role: MemberRole.ADMIN,
    });
    const created = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${admin.organization.id}/projects`,
      admin.accessToken,
      { name: "fixture-app", description: "" },
    );
    projectId = created.json().id;
    base = `/org/${admin.organization.id}/projects/${projectId}/ai_scans`;
  });

  it("lists the findings with their verdicts, flags and merges", async () => {
    const scan = await seed(new Date(), true);

    const data = (await get(`/${scan.id}/findings`)).json().data;

    expect(keys(data.findings)).toEqual(["F1", "F2", "F3", "F4", "F6"]);
    expect(data.findings[2]).toMatchObject({
      key: "F3",
      verdict: "accepted",
      unverified: false,
      verifier_summary: "Request input reaches the sink unchecked.",
      review_state: "confirmed",
      cwe: "CWE-89",
      owasp: "A03: Injection",
      citation_flags: ["Citation 1: quoted lines not found"],
      overlap: [],
    });
    expect(data.findings[3]).toMatchObject({ key: "F4", also: ["F5"] });
    expect(data.findings[4]).toMatchObject({
      key: "F6",
      verdict: "refuted",
      unverified: false,
      review_state: "false_positive",
    });
  });

  it("shows a finding's explanation, path, citations, verifier and pass", async () => {
    const scan = await seed(new Date(), true);

    const page = (await get(`/${scan.id}/findings/F5`)).json().data;

    expect(page).toMatchObject({
      key: "F4",
      file: "src/routes/files.ts",
      line: 10,
      explanation: "Caller input reaches this line without a check.",
      source_to_sink: [
        { file: "src/routes/files.ts", line: 1, note: "request input enters" },
      ],
      citations: [
        {
          file: "src/routes/files.ts",
          start_line: 10,
          end_line: 10,
          lines: ['const file = path.join("/srv/files", req.params.name);'],
          flag: null,
        },
      ],
      verifier: {
        summary: "Request input reaches the sink unchecked.",
        reason: "The path from the request to the sink has no check.",
      },
      advice: {
        attacker: "Anyone who can send a request to this route.",
        fix: "Check the request input in src/routes/files.ts before it reaches the sink.",
        impact: "They control what the sink in src/routes/files.ts does.",
        test: "Send a request with unexpected input and expect it to be refused.",
      },
      how_found: {
        slice: { key: "S1", title: "Routes" },
        hypothesis: { key: "H4", focus: "path-traversal" },
        pass: 1,
        verifier: "P23",
      },
    });
    expect(page.reviews[0]).toMatchObject({
      state: "confirmed",
      source: "checkpoint",
    });
  });

  it("carries the checkpoint reviews over to the same findings in a later scan", async () => {
    const earlierOn = new Date(Date.now() - 86_400_000);
    await seed(earlierOn, true);
    const later = await seed(new Date(), false);

    await testHelper.getApp().get(AiScanSweep).sweep();

    const all = (await get(`/${later.id}/findings`)).json().data;
    expect(
      all.findings.map(
        (f: { key: string; review_state: string; is_new: boolean }) => [
          f.key,
          f.review_state,
          f.is_new,
        ],
      ),
    ).toEqual([
      ["F1", "confirmed", false],
      ["F2", "confirmed", false],
      ["F3", "confirmed", false],
      ["F4", "confirmed", false],
      ["F6", "false_positive", false],
    ]);
    const page = (await get(`/${later.id}/findings/F6`)).json().data;
    expect(page.reviews[0]).toMatchObject({
      source: "carry_over",
      state: "false_positive",
      note: "rejected at the findings checkpoint",
    });
  });

  it("exports the kept findings to SARIF with the service's path as a code flow", async () => {
    const scan = await seed(new Date(), true);

    const sarif = (await get(`/${scan.id}/sarif`)).json();

    const results = sarif.runs[0].results;
    expect(
      results.map((r: { properties: { key: string } }) => r.properties.key),
    ).toEqual(["F1", "F2", "F3", "F4"]);
    expect(results[3].message.text).toContain(
      "Suggested fix: Check the request input in src/routes/files.ts",
    );
    expect(results[3]).toMatchObject({
      ruleId: "CWE-22",
      level: "error",
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: "src/routes/files.ts" },
            region: { startLine: 10 },
          },
        },
      ],
      codeFlows: [
        {
          threadFlows: [
            {
              locations: [
                {
                  location: {
                    physicalLocation: {
                      artifactLocation: { uri: "src/routes/files.ts" },
                      region: { startLine: 1 },
                    },
                    message: { text: "request input enters" },
                  },
                },
              ],
            },
          ],
        },
      ],
      properties: { key: "F4", verdict: "accepted", review_state: "confirmed" },
    });
  });
});
