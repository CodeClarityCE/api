import { randomUUID } from "crypto";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { VulnerabilityInstanceWriter } from "../../src/codeclarity_modules/vulnerability_instances/vulnerability-instance-writer.service";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

const version = "1.0.0";

const dependency = (children: object = {}) => ({
  Licenses: ["MIT"],
  Dependencies: children,
  Prod: true,
  Direct: true,
  Transitive: false,
});

const sbomOutput = (info: object) => ({
  workspaces: {
    ".": {
      dependencies: {
        parent: { [version]: dependency({ child: version }) },
        child: { [version]: dependency() },
      },
      start: {
        dependencies: [{ name: "parent", version, constraint: version }],
        dev_dependencies: [],
      },
    },
  },
  analysis_info: { status: "success", package_manager: "NPM", ...info },
});

const vulnsOutput = (info: object) => ({
  workspaces: {
    ".": {
      Vulnerabilities: [
        {
          Id: "TEST-0001",
          Sources: ["OSV"],
          AffectedDependency: "child",
          AffectedVersion: version,
          VulnerabilityId: "TEST-0001",
          Severity: { Severity: 7.5, SeverityType: "CVSS_V31", Vector: "" },
          Conflict: { ConflictWinner: "OSV", ConflictFlag: "NO_CONFLICT" },
        },
      ],
    },
  },
  analysis_info: { status: "success", ...info },
});

const licensesOutput = (info: object) => ({
  workspaces: {
    ".": {
      LicensesDepMap: { MIT: [`child@${version}`] },
      NonSpdxLicensesDepMap: {},
      LicenseComplianceViolations: [],
      DependencyInfo: {},
    },
  },
  analysis_info: {
    status: "success",
    stats: { license_dist: { MIT: 1 } },
    ...info,
  },
});

const codeqlOutput = (info: object) => ({
  workspaces: { ".": { results: [] } },
  analysis_info: { status: "failure", ...info },
});

const error = (text: string) => ({
  public_error: { description: "Analysis failed", key: "GenericException" },
  private_error: { description: text, key: `Key-${text}` },
});

interface Seeded {
  user: TestUser;
  base: string;
  query: string;
  text: string;
}

beforeAll(async () => {
  await testHelper.setupTestApp();
});

afterAll(async () => {
  await testHelper.teardownTestApp();
});

describe("Stored plugin errors in result routes (e2e)", () => {
  let first: Seeded;
  let second: Seeded;

  // One organization with one analysis whose rows hold the given errors.
  const seed = async (
    email: string,
    errors: (text: string) => object[],
  ): Promise<Seeded> => {
    const user = await testHelper.createTestUser({
      email,
      role: MemberRole.ADMIN,
    });
    const orgId = user.organization.id;
    const create = async (path: string, body: object) =>
      (
        await testHelper.makeAuthenticatedRequest(
          "POST",
          `/org/${orgId}${path}`,
          user.accessToken,
          body,
        )
      ).json().id as string;
    const project = await create("/projects", {
      name: "Errors project",
      description: "Has stored errors",
    });
    const analyzerId = await create("/analyzers", {
      name: "Errors analyzer",
      description: "Runs js-sbom",
      steps: [[{ name: "js-sbom", version: "1.0.0", config: {} }]],
    });
    const id = randomUUID();
    const text = `private-${randomUUID()}`;
    const data = testHelper.getDataSource();
    await data.query(
      `INSERT INTO analysis (id, created_on, config, status, steps, branch, "projectId", "organizationId", "analyzerId")
       VALUES ($1, now(), '{}', 'completed', '[]', 'main', $2, $3, $4)`,
      [id, project, orgId, analyzerId],
    );
    const own = { errors: errors(text) };
    for (const [plugin, result] of [
      ["js-sbom", sbomOutput(own)],
      // Some stored rows use the camelCase key
      ["php-sbom", { ...sbomOutput({}), analysisInfo: own }],
      ["vuln-finder", vulnsOutput(own)],
      ["license-finder", licensesOutput(own)],
      ["codeql", codeqlOutput(own)],
    ] as const) {
      await data.query(
        `INSERT INTO result (result, plugin, created_on, "analysisId") VALUES ($1, $2, now(), $3)`,
        [JSON.stringify(result), plugin, id],
      );
    }
    return {
      user,
      base: `/org/${orgId}/projects/${project}`,
      query: `org_id=${orgId}&project_id=${project}&analysis_id=${id}`,
      text,
    };
  };

  beforeAll(async () => {
    await testHelper.cleanDatabase();
    second = await seed("second@errors.com", (text) => [error(text)]);
    // The first analysis's rows also hold the second one's error.
    first = await seed("first@errors.com", (text) => [
      error(second.text),
      error(text),
    ]);
    await testHelper.getApp().get(VulnerabilityInstanceWriter).writePending();
  });

  const body = async (path: string) => {
    const response = await testHelper.makeAuthenticatedRequest(
      "GET",
      path,
      first.user.accessToken,
    );
    expect(response.statusCode).toBe(200);
    return response.body;
  };

  const expectNoPrivateText = (text: string) => {
    expect(text).not.toContain(first.text);
    expect(text).not.toContain(second.text);
    expect(text).not.toContain("private_error");
  };

  it.each(["js-sbom", "php-sbom", "vuln-finder", "license-finder", "codeql"])(
    "returns the %s result without private error texts",
    async (type) => {
      const text = await body(`/result?${first.query}&type=${type}`);

      expectNoPrivateText(text);
      const { data } = JSON.parse(text) as {
        data: { plugin: string; result: Record<string, object> };
      };
      expect(data.plugin).toBe(type);
      expect(data.result["workspaces"]).toHaveProperty(["."]);
      expect(data.result["analysis_info"]).toHaveProperty("status");
      expect(data.result["analysis_info"]).not.toHaveProperty("errors");
    },
  );

  it.each([
    "sbom?workspace=.",
    "sbom/stats?workspace=.",
    "sbom/workspaces",
    `sbom/dependency?workspace=.&dependency=child@${version}`,
    `sbom/dependency/graph?workspace=.&dependency=child@${version}`,
    "vulnerabilities?workspace=.",
    "vulnerabilities/stats?workspace=.",
    "vulnerabilities/malicious-packages?workspace=.",
    "vulnerabilities/knowledge-snapshot",
    "vulnerabilities/source-comparison?workspace=.",
    "licenses?workspace=.",
    "licenses/MIT/dependencies?workspace=.",
  ])("answers analysis/%s without private error texts", async (route) => {
    const analysisId = new URLSearchParams(first.query).get("analysis_id");
    const [path, query = ""] = route.split("?");
    const text = await body(
      `${first.base}/analysis/${analysisId}/${path}?${query}`,
    );

    expectNoPrivateText(text);
  });

  it("lists the runs without private error texts", async () => {
    const analysisId = new URLSearchParams(first.query).get("analysis_id");

    expectNoPrivateText(
      await body(`${first.base}/analyses/${analysisId}/runs`),
    );
  });

  it.each(["openvex", "cyclonedx"])(
    "exports the %s VEX document without private error texts",
    async (format) => {
      expectNoPrivateText(await body(`${first.base}/vex?format=${format}`));
    },
  );
});
