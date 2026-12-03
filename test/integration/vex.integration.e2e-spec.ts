import Ajv from "ajv";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { readFileSync } from "fs";
import { join } from "path";
import { DataSource } from "typeorm";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { VexClock } from "../../src/codeclarity_modules/vex/vex-clock";
import { testHelper, type TestUser } from "../utils/integration-test-helper";
import { KnowledgePackageFixtures } from "../utils/knowledge-package-fixtures";
import {
  createRunDatabase,
  dropRunDatabase,
  runDatabaseName,
} from "../utils/run-database";
import {
  type FindingFixture,
  VulnerabilityInstanceFixtures,
} from "../utils/vulnerability-instance-fixtures";

// The schema is openvex/spec's openvex_json_schema.json at a68ccd1 (OpenVEX 0.2.0).
const OPENVEX_SCHEMA = JSON.parse(
  readFileSync(join(__dirname, "fixtures/vex/openvex.schema.json"), "utf8"),
) as object;
const EXPECTED_OPENVEX: unknown = JSON.parse(
  readFileSync(join(__dirname, "fixtures/vex/openvex-expected.json"), "utf8"),
);
const EXPECTED_CYCLONEDX: unknown = JSON.parse(
  readFileSync(join(__dirname, "fixtures/vex/cyclonedx-expected.json"), "utf8"),
);
// CycloneDX/specification's schema directory at 1.6.1 (8a27bfd), with the two schemas it references.
const CYCLONEDX_SCHEMAS = [
  readFileSync(
    join(__dirname, "fixtures/vex/cyclonedx/spdx.schema.json"),
    "utf8",
  ),
  readFileSync(
    join(__dirname, "fixtures/vex/cyclonedx/jsf-0.82.schema.json"),
    "utf8",
  ),
  readFileSync(
    join(__dirname, "fixtures/vex/cyclonedx/bom-1.6.schema.json"),
    "utf8",
  ),
].map((text) => JSON.parse(text) as object);

/** The analysis the CLI's fake API also serves (backend cmd/testdata/cyclonedx-components.json). */
interface ComponentsFixture {
  packages: { name: string; version: string; license: string }[];
  workspaces: Record<
    string,
    Parameters<
      VulnerabilityInstanceFixtures["analysis"]
    >[0]["workspaces"][string]
  >;
  sbom: Record<string, Record<string, string>[]>;
  components: object[];
}
const COMPONENTS_FIXTURE = JSON.parse(
  readFileSync(
    join(__dirname, "fixtures/vex/cyclonedx-components.json"),
    "utf8",
  ),
) as ComponentsFixture;

const GENERATED_AT = new Date("2030-01-01T00:00:00.000Z");
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const DAY_MS = 24 * 60 * 60 * 1000;

// Source verdicts that hide an instance as contradicted (ADR 0013).
const contradicted = [
  { source: "gcve", verdict: "matched" },
  { source: "osv", verdict: "version_excluded" },
  { source: "nvd", verdict: "no_record" },
];

// A finding of `pkg@version`; `fixed` resolves it, none leaves it without a fix.
const finding = (
  id: string,
  pkg: string,
  version: string,
  fixed?: string,
  extra: Partial<FindingFixture> = {},
): FindingFixture => ({
  id,
  dependency: pkg,
  version,
  score: 9.8,
  ranges: [{ source: "OSV", ...(fixed ? { fixed } : {}) }],
  ...extra,
});

interface OpenVexStatement {
  vulnerability: { name: string };
  status: string;
  products: { "@id": string; subcomponents: { "@id": string }[] }[];
  action_statement?: string;
}

interface OpenVexDocument {
  "@id": string;
  statements: OpenVexStatement[];
}

interface CycloneDxDocument {
  serialNumber: string;
  components: { "bom-ref": string }[];
  vulnerabilities: {
    id: string;
    analysis: object;
    affects: { ref: string }[];
  }[];
}

describe("VEX export (e2e)", () => {
  let admin: TestUser;
  let seed: VulnerabilityInstanceFixtures;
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
    process.env["KNOWLEDGE_TEST_DB_NAME"] = knowledgeDb;
    await testHelper.setupTestApp();
    jest
      .spyOn(testHelper.getApp().get(VexClock), "now")
      .mockReturnValue(GENERATED_AT);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await testHelper.teardownTestApp();
    delete process.env["KNOWLEDGE_TEST_DB_NAME"];
    if (knowledge?.isInitialized) await knowledge.destroy();
    await dropRunDatabase(knowledgeDb);
  });

  beforeEach(async () => {
    await testHelper.cleanDatabase();
    admin = await testHelper.createTestUser({
      email: "admin@vex.com",
      orgName: "Acme Shop",
      role: MemberRole.ADMIN,
    });
    seed = new VulnerabilityInstanceFixtures(admin);
  });

  const db = () => testHelper.getDataSource();

  const vex = (
    projectId: string,
    query = "",
    secret = admin.accessToken,
    format = "openvex",
  ) =>
    testHelper.makeAuthenticatedRequest(
      "GET",
      `/org/${admin.organization.id}/projects/${projectId}/vex?format=${format}${query}`,
      secret,
    );

  const bom = async (projectId: string): Promise<CycloneDxDocument> => {
    const response = await vex(projectId, "", admin.accessToken, "cyclonedx");
    expect(response.statusCode).toBe(200);
    return response.json() as CycloneDxDocument;
  };

  const document = async (
    projectId: string,
    query = "",
  ): Promise<OpenVexDocument> => {
    const response = await vex(projectId, query);
    expect(response.statusCode).toBe(200);
    return response.json() as OpenVexDocument;
  };

  const except = async (body: object): Promise<string> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${admin.organization.id}/exceptions`,
      admin.accessToken,
      { statement: "Reviewed.", expires_on: null, ...body },
    );
    expect(response.statusCode).toBe(201);
    return (response.json() as { id: string }).id;
  };

  // Pins an exception's timestamps, so the document is the same on every run.
  const pin = async (
    id: string,
    updated: string,
    expires: string | null = null,
  ): Promise<void> => {
    await db().query(
      `UPDATE vulnerability_exception
       SET created_on = '2029-06-01T00:00:00Z', updated_on = $2, expires_on = COALESCE($3::timestamptz, expires_on)
       WHERE id = $1`,
      [id, updated, expires],
    );
  };

  const issueToken = async (scope: "read"): Promise<string> => {
    const response = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${admin.organization.id}/tokens`,
      admin.accessToken,
      {
        name: `vex-${scope}`,
        scope,
        expires_on: new Date(Date.now() + DAY_MS).toISOString(),
      },
    );
    return (response.json() as { data: { secret: string } }).data.secret;
  };

  // A GitHub project analysed at COMMIT, with one instance per row of the spec's status table.
  const seedShop = async (): Promise<{
    projectId: string;
    analysisId: string;
  }> => {
    const projectId = await seed.project("shop");
    await db().query(
      `UPDATE project SET url = 'https://github.com/acme/shop', integration_provider = 'GITHUB' WHERE id = $1`,
      [projectId],
    );
    const lodash = finding("CVE-2099-7001", "lodash", "4.17.15", "4.17.21", {
      osvAliases: ["GHSA-7001-aaaa-bbbb"],
    });
    const analysisId = await seed.analysis({
      projectId,
      workspaces: {
        ".": {
          topLevel: ["lodash@4.17.15"],
          findings: [
            lodash,
            finding("CVE-2099-7002", "qs", "1.0.0"),
            finding("CVE-2099-7003", "@acme/pkg-a", "1.0.0", "2.0.0"),
            finding("CVE-2099-7004", "pkg-b", "1.0.0", "2.0.0"),
            finding("CVE-2099-7005", "pkg-c", "1.0.0", "2.0.0"),
            finding("CVE-2099-7006", "pkg-d", "1.0.0", "2.0.0"),
            finding("CVE-2099-7007", "pkg-e", "1.0.0", "2.0.0"),
            finding("CVE-2099-7008", "pkg-f", "1.0.0", "2.0.0"),
            finding("CVE-2099-7009", "pkg-g", "1.0.0", "2.0.0"),
            finding("CVE-2099-7010", "pkg-h", "1.0.0", "2.0.0", {
              verdicts: contradicted,
            }),
          ],
        },
        "packages/web": {
          topLevel: ["lodash@4.17.15"],
          findings: [lodash],
        },
      },
    });
    await seed.store();
    await db().query(
      `UPDATE analysis SET created_on = '2029-05-01T10:00:00Z', commit_hash = $2 WHERE id = $1`,
      [analysisId, COMMIT],
    );

    const notAffected = (vulnerability_id: string, justification: string) =>
      except({
        project_id: projectId,
        vulnerability_id,
        kind: "not_affected",
        justification,
        statement: `Not affected: ${justification}.`,
      });
    await pin(
      await notAffected("CVE-2099-7003", "component_not_present"),
      "2029-07-03T00:00:00Z",
    );
    await pin(
      await notAffected("CVE-2099-7004", "vulnerable_code_not_present"),
      "2029-07-04T00:00:00Z",
    );
    await pin(
      await notAffected("CVE-2099-7005", "vulnerable_code_not_in_execute_path"),
      "2029-07-05T00:00:00Z",
    );
    await pin(
      await notAffected(
        "CVE-2099-7006",
        "vulnerable_code_cannot_be_controlled_by_adversary",
      ),
      "2029-07-06T00:00:00Z",
    );
    await pin(
      await notAffected("CVE-2099-7007", "inline_mitigations_already_exist"),
      "2029-07-07T00:00:00Z",
    );
    await pin(
      await except({
        project_id: projectId,
        vulnerability_id: "CVE-2099-7008",
        package: "pkg-f",
        kind: "false_positive",
        statement: "The advisory is about another pkg-f.",
      }),
      "2029-07-08T00:00:00Z",
    );
    await pin(
      await except({
        project_id: null,
        vulnerability_id: "CVE-2099-7009",
        kind: "accepted_risk",
        statement: "Replaced by pkg-z next quarter.",
        expires_on: new Date(Date.now() + 30 * DAY_MS).toISOString(),
      }),
      "2029-07-09T00:00:00Z",
      "2030-03-31T12:00:00Z",
    );
    return { projectId, analysisId };
  };

  it("states every shown and excepted instance of the current analysis as the checked-in OpenVEX document", async () => {
    const { projectId } = await seedShop();

    const response = await vex(projectId);

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe(
      "application/json; charset=utf-8",
    );
    expect(response.headers["content-disposition"]).toBe(
      'attachment; filename="shop.openvex.json"',
    );
    expect(response.json()).toEqual(EXPECTED_OPENVEX);
  });

  it("validates against the OpenVEX JSON schema", async () => {
    const { projectId } = await seedShop();
    const ajv = new Ajv2020({ allErrors: true, strictRequired: false });
    addFormats(ajv);
    // OpenVEX's schema uses "iri", which ajv-formats lacks; a scheme then no whitespace.
    ajv.addFormat("iri", /^[a-z][a-z0-9+.-]*:\S*$/i);
    const validate = ajv.compile(OPENVEX_SCHEMA);

    const valid = validate(await document(projectId));

    expect(validate.errors ?? []).toEqual([]);
    expect(valid).toBe(true);
  });

  it("gives a project with no findings an OpenVEX document with no statements, outside the schema's minItems (ADR 0028)", async () => {
    const projectId = await seed.project("clean");
    await seed.analysis({
      projectId,
      workspaces: { ".": { topLevel: ["lodash@4.17.21"], findings: [] } },
    });
    await seed.store();

    const response = await vex(projectId);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ statements: [] });
  });

  it("states every shown and excepted instance of the current analysis as the checked-in CycloneDX document", async () => {
    const { projectId } = await seedShop();

    const response = await vex(projectId, "", admin.accessToken, "cyclonedx");

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe(
      "application/vnd.cyclonedx+json; version=1.6; charset=utf-8",
    );
    expect(response.headers["content-disposition"]).toBe(
      'attachment; filename="shop.cyclonedx.json"',
    );
    expect(response.json()).toEqual(EXPECTED_CYCLONEDX);
  });

  it("maps each exception kind and justification to CycloneDX analysis as the spec's table says", async () => {
    const { projectId } = await seedShop();

    const doc = await bom(projectId);

    const analysis = (id: string) =>
      doc.vulnerabilities.find((v) => v.id === id)?.analysis;
    const fields = (id: string) => {
      const { state, justification, response } = analysis(id) as Record<
        string,
        unknown
      >;
      return { state, justification, response };
    };
    expect(fields("CVE-2099-7001")).toEqual({
      state: "exploitable",
      justification: undefined,
      response: ["update"],
    });
    expect(fields("CVE-2099-7002")).toEqual({
      state: "exploitable",
      justification: undefined,
      response: undefined,
    });
    expect(fields("CVE-2099-7003")).toMatchObject({
      state: "not_affected",
      justification: "code_not_present",
    });
    expect(fields("CVE-2099-7004")).toMatchObject({
      state: "not_affected",
      justification: "code_not_present",
    });
    expect(fields("CVE-2099-7005")).toMatchObject({
      state: "not_affected",
      justification: "code_not_reachable",
    });
    expect(fields("CVE-2099-7006")).toMatchObject({
      state: "not_affected",
      justification: "requires_environment",
    });
    expect(fields("CVE-2099-7007")).toMatchObject({
      state: "not_affected",
      justification: "protected_by_mitigating_control",
    });
    expect(fields("CVE-2099-7008")).toEqual({
      state: "false_positive",
      justification: undefined,
      response: undefined,
    });
    expect(fields("CVE-2099-7009")).toEqual({
      state: "exploitable",
      justification: undefined,
      response: ["will_not_fix"],
    });
    expect(analysis("CVE-2099-7008")).toMatchObject({
      detail: "The advisory is about another pkg-f.",
    });
    expect(analysis("CVE-2099-7010")).toBeUndefined();
  });

  it("validates against the CycloneDX 1.6 schema, and every affects names a component of the BOM", async () => {
    const { projectId } = await seedShop();
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);
    const [spdx, jsf, bomSchema] = CYCLONEDX_SCHEMAS as [
      object,
      object,
      object,
    ];
    ajv.addSchema(spdx);
    ajv.addSchema(jsf);
    const validate = ajv.compile(bomSchema);

    const doc = await bom(projectId);
    const valid = validate(doc);

    expect(validate.errors ?? []).toEqual([]);
    expect(valid).toBe(true);
    const refs = new Set(doc.components.map((c) => c["bom-ref"]));
    const affects = doc.vulnerabilities.flatMap((v) =>
      v.affects.map((a) => a.ref),
    );
    expect(affects.length).toBeGreaterThan(0);
    expect(affects.filter((ref) => !refs.has(ref))).toEqual([]);
  });

  // The CLI's test of its cyclonedx SBOM serves the same fixture's `sbom` and expects the same components.
  it("names the components the CLI's CycloneDX SBOM names for the same analysis", async () => {
    const packages = new KnowledgePackageFixtures(knowledge);
    await packages.clear();
    for (const p of COMPONENTS_FIXTURE.packages) {
      await packages.publish({
        name: p.name,
        license: p.license,
        versions: { [p.version]: "1 day" },
      });
    }
    const projectId = await seed.project("fixture");
    const analysisId = await seed.analysis({
      projectId,
      workspaces: COMPONENTS_FIXTURE.workspaces,
    });
    await seed.store();

    const served: Record<string, Record<string, string>[]> = {};
    for (const workspace of Object.keys(COMPONENTS_FIXTURE.sbom)) {
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        `/org/${admin.organization.id}/projects/${projectId}/analysis/${analysisId}/sbom?workspace=${encodeURIComponent(workspace)}&entries_per_page=100`,
        admin.accessToken,
      );
      expect(response.statusCode).toBe(200);
      served[workspace] = (
        response.json() as { data: Record<string, string>[] }
      ).data
        .map(({ name, version, purl, license }) => ({
          name: name!,
          version: version!,
          purl: purl!,
          ...(license ? { license } : {}),
        }))
        .sort((a, b) => (a.purl < b.purl ? -1 : 1));
    }
    const doc = await bom(projectId);
    await packages.clear();

    expect(served).toEqual(COMPONENTS_FIXTURE.sbom);
    expect(doc.components).toEqual(COMPONENTS_FIXTURE.components);
  });

  it("names an uploaded project by its CodeClarity urn", async () => {
    const projectId = await seed.project("upload", "");
    await seed.analysis({
      projectId,
      workspaces: {
        ".": { findings: [finding("CVE-2099-7101", "qs", "1.0.0")] },
      },
    });
    await seed.store();

    const doc = await document(projectId);

    expect(doc.statements.map((s) => s.products)).toEqual([
      [
        {
          "@id": `urn:codeclarity:project:${projectId}`,
          subcomponents: [{ "@id": "pkg:npm/qs@1.0.0" }],
        },
      ],
    ]);
  });

  it("states the analysis named, with the remediations computed for it", async () => {
    const projectId = await seed.project("api");
    const older = await seed.analysis({
      projectId,
      age: "2 days",
      workspaces: {
        ".": {
          topLevel: ["lodash@4.17.15"],
          findings: [finding("CVE-2099-7201", "lodash", "4.17.15", "4.17.21")],
        },
      },
    });
    await seed.analysis({
      projectId,
      workspaces: {
        ".": { findings: [finding("CVE-2099-7202", "qs", "1.0.0")] },
      },
    });
    await seed.store();

    const current = await document(projectId);
    const named = await document(projectId, `&analysis_id=${older}`);

    expect(current.statements.map((s) => s.vulnerability.name)).toEqual([
      "CVE-2099-7202",
    ]);
    expect(
      named.statements.map((s) => [s.vulnerability.name, s.action_statement]),
    ).toEqual([
      [
        "CVE-2099-7201",
        "Upgrade lodash to 4.17.21: npm install lodash@^4.17.21",
      ],
    ]);
  });

  it("refuses a project without a current analysis and an analysis of another project", async () => {
    const empty = await seed.project("empty");
    const other = await seed.project("other");
    const otherAnalysis = await seed.analysis({
      projectId: other,
      workspaces: { ".": { findings: [] } },
    });
    await seed.store();

    const none = await vex(empty);
    const foreign = await vex(empty, `&analysis_id=${otherAnalysis}`);

    expect(none.statusCode).toBe(409);
    expect(none.json()).toMatchObject({
      error_code: "VexAnalysisNotAvailable",
    });
    expect(foreign.statusCode).toBe(404);
  });

  // Every token scope includes read, so only another organization's token is refused.
  it("is readable with a read token and refused to another organization's token", async () => {
    const { projectId } = await seedShop();
    const outsider = await testHelper.createTestUser({
      email: "outsider@other-vex.com",
      orgName: "Other",
      role: MemberRole.ADMIN,
    });
    const response = await testHelper.makeAuthenticatedRequest(
      "POST",
      `/org/${outsider.organization.id}/tokens`,
      outsider.accessToken,
      {
        name: "vex-outsider",
        scope: "read",
        expires_on: new Date(Date.now() + DAY_MS).toISOString(),
      },
    );
    const outsiderSecret = (response.json() as { data: { secret: string } })
      .data.secret;

    const read = await vex(projectId, "", await issueToken("read"));
    const foreign = await vex(projectId, "", outsiderSecret);

    expect(read.statusCode).toBe(200);
    expect(foreign.statusCode).toBe(403);
  });
});
