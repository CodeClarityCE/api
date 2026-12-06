import { createHmac } from "crypto";
import { createServer, type IncomingMessage, type Server } from "http";
import type { AddressInfo } from "net";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { AiScan } from "../../src/codeclarity_modules/ai_scans/ai-scan.entity";
import { auditEntries, readAuditLog } from "../utils/audit-log";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

const DAY = 24 * 60 * 60 * 1000;
// Source text the archive carries; it must never reach the audit log.
const SOURCE = "const password = 'CANARY-record-source';";

// Checks a token the way service-ai-scan does: HMAC-SHA256 under a subkey of the secrets key.
function validToken(header: string | undefined, org: string, scan: string) {
  const [exp, mac] = (header ?? "").replace(/^Bearer /, "").split(".");
  const subkey = createHmac(
    "sha256",
    Buffer.from(process.env["SECRETS_ENCRYPTION_KEY"]!, "hex"),
  )
    .update("codeclarity ai-scan record download v1")
    .digest();
  const want = createHmac("sha256", subkey)
    .update(`${org}.${scan}.${exp}`)
    .digest("hex");
  const left = Number(exp) * 1000 - Date.now();
  return mac === want && left > 0 && left <= 5 * 60 * 1000;
}

describe("AI scan record download (integration)", () => {
  let admin: TestUser;
  let member: TestUser;
  let moderator: TestUser;
  let projectId: string;
  let base: string;
  let records: Server;
  let seen: IncomingMessage[];
  let answer: { status: number; body: string };
  let previousUrl: string | undefined;

  const seedScan = async (fields: Partial<AiScan> = {}): Promise<AiScan> =>
    testHelper
      .getDataSource()
      .getRepository(AiScan)
      .save({
        organization: { id: admin.organization.id },
        project: { id: projectId },
        mode: "companion",
        status: "finished",
        created_on: new Date(),
        ended_on: new Date(),
        ...fields,
      } as unknown as AiScan);

  const download = (scanId: string, token = admin.accessToken) =>
    testHelper.makeAuthenticatedRequest(
      "GET",
      `${base}/${scanId}/record`,
      token,
    );

  beforeAll(async () => {
    await testHelper.setupTestApp();
    // Stands in for the AI scan service's record server.
    records = createServer((req, res) => {
      seen.push(req);
      res.writeHead(answer.status, { "content-type": "application/zstd" });
      res.end(answer.body);
    });
    await new Promise<void>((resolve) => records.listen(0, resolve));
    previousUrl = process.env["AI_SCAN_RECORDS_URL"];
    process.env["AI_SCAN_RECORDS_URL"] =
      `http://127.0.0.1:${(records.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    process.env["AI_SCAN_RECORDS_URL"] = previousUrl;
    await new Promise((resolve) => records.close(resolve));
    await testHelper.teardownTestApp();
  });

  beforeEach(async () => {
    seen = [];
    answer = { status: 200, body: `zstd archive: ${SOURCE}` };
    await testHelper.cleanDatabase();
    admin = await testHelper.createTestUser({
      email: "admin@ai-scan-records.test",
      orgName: "AI Scan Records Org",
      role: MemberRole.ADMIN,
    });
    member = await testHelper.createTestUser({
      email: "member@ai-scan-records.test",
      organization: admin.organization,
      role: MemberRole.USER,
    });
    moderator = await testHelper.createTestUser({
      email: "moderator@ai-scan-records.test",
      organization: admin.organization,
      role: MemberRole.MODERATOR,
    });
    const created = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${admin.organization.id}/projects`,
      admin.accessToken,
      { name: "recorded", description: "" },
    );
    projectId = created.json().id;
    base = `/org/${admin.organization.id}/projects/${projectId}/ai_scans`;
  });

  it("streams the archive to an ADMIN and audits it at High", async () => {
    const scan = await seedScan();
    const res = await download(scan.id);

    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zstd");
    expect(res.headers["content-disposition"]).toBe(
      `attachment; filename="ai-scan-${scan.id}-record.tar.zst"`,
    );
    expect(res.body).toBe(`zstd archive: ${SOURCE}`);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe(`/records/${admin.organization.id}/${scan.id}`);
    expect(
      validToken(
        seen[0]!.headers.authorization,
        admin.organization.id,
        scan.id,
      ),
    ).toBe(true);
    expect(await auditEntries(admin, "AiScanRecordDownloaded")).toEqual([
      expect.objectContaining({
        action_class: "AiScan",
        action_severity: 2,
        blame_on_email: admin.user.email,
        description:
          "The User downloaded the record of an AI scan of project recorded.",
      }),
    ]);
    expect(JSON.stringify(await readAuditLog(admin))).not.toContain(
      "CANARY-record-source",
    );
  });

  it("refuses USERs, MODERATORs and organization tokens", async () => {
    const scan = await seedScan();
    const issued = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${admin.organization.id}/tokens`,
      admin.accessToken,
      {
        name: "ci-read",
        scope: "read",
        expires_on: new Date(Date.now() + DAY).toISOString(),
      },
    );
    const orgToken = issued.json().data.secret;

    expect((await download(scan.id, member.accessToken)).statusCode).toBe(403);
    expect((await download(scan.id, moderator.accessToken)).statusCode).toBe(
      403,
    );
    expect((await download(scan.id, orgToken)).statusCode).toBe(403);
    expect(seen).toHaveLength(0);
    expect(await auditEntries(admin, "AiScanRecordDownloaded")).toEqual([]);
  });

  it("answers 410 once the record expired, without asking the service", async () => {
    const scan = await seedScan({ record_deleted_at: new Date() });
    const res = await download(scan.id);
    expect(res.statusCode).toBe(410);
    expect(res.json().error_code).toBe("AiScanRecordDeleted");
    expect(seen).toHaveLength(0);
    expect(await auditEntries(admin, "AiScanRecordDownloaded")).toEqual([]);
  });

  it("passes on the service's not found and gone", async () => {
    const scan = await seedScan();
    answer = { status: 404, body: "not found" };
    expect((await download(scan.id)).statusCode).toBe(404);
    answer = { status: 410, body: "record deleted" };
    expect((await download(scan.id)).json().error_code).toBe(
      "AiScanRecordDeleted",
    );
    expect(await auditEntries(admin, "AiScanRecordDownloaded")).toEqual([]);
  });

  it("answers 503 when the AI scan service is not set up or does not answer", async () => {
    const scan = await seedScan();
    const url = process.env["AI_SCAN_RECORDS_URL"];
    try {
      delete process.env["AI_SCAN_RECORDS_URL"];
      const off = await download(scan.id);
      expect(off.statusCode).toBe(503);
      expect(off.json().error_code).toBe("AiScanRecordsUnavailable");
      process.env["AI_SCAN_RECORDS_URL"] = "http://127.0.0.1:1";
      expect((await download(scan.id)).statusCode).toBe(503);
    } finally {
      process.env["AI_SCAN_RECORDS_URL"] = url;
    }
    answer = { status: 403, body: "forbidden" };
    expect((await download(scan.id)).statusCode).toBe(503);
    expect(await auditEntries(admin, "AiScanRecordDownloaded")).toEqual([]);
  });

  it("does not serve another organization's scan", async () => {
    const other = await testHelper.createTestUser({
      email: "other@ai-scan-records.test",
      orgName: "Other Org",
      role: MemberRole.ADMIN,
    });
    const scan = await seedScan({
      organization: { id: other.organization.id },
    } as Partial<AiScan>);
    expect((await download(scan.id)).statusCode).toBe(404);
    expect(seen).toHaveLength(0);
  });
});
