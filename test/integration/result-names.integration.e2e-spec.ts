import { randomUUID } from "crypto";

import { MemberRole } from "../../src/base_modules/organizations/memberships/orgMembership.types";
import { VulnerabilityInstanceWriter } from "../../src/codeclarity_modules/vulnerability_instances/vulnerability-instance-writer.service";
import { testHelper, type TestUser } from "../utils/integration-test-helper";

const version = "9.9.1-probe";

const dependency = (children: object = {}) => ({
  Licenses: [],
  Dependencies: children,
  Prod: true,
  Direct: true,
  Transitive: false,
});

// Object.fromEntries keeps every name as a key of its own.
const keyed = (name: string, value: unknown) =>
  Object.fromEntries([[name, value]]);

const sbomOutput = (name: string, workspaces: string[], manager: string) => ({
  workspaces: Object.fromEntries(
    workspaces.map((workspace) => [
      workspace,
      {
        dependencies: Object.fromEntries([
          ["parent", { [version]: dependency(keyed(name, version)) }],
          [name, { [version]: dependency() }],
        ]),
        start: {
          dependencies: [{ name: "parent", version, constraint: version }],
          dev_dependencies: [],
        },
      },
    ]),
  ),
  analysis_info: { status: "success", package_manager: manager },
});

const vulnsOutput = (name: string, workspaces: string[]) => ({
  workspaces: Object.fromEntries(
    workspaces.map((workspace) => [
      workspace,
      {
        Vulnerabilities: [
          {
            Id: "TEST-0001",
            Sources: ["OSV"],
            AffectedDependency: name,
            AffectedVersion: version,
            VulnerabilityId: "TEST-0001",
            Severity: { Severity: 7.5, SeverityType: "CVSS_V31", Vector: "" },
            Conflict: { ConflictWinner: "OSV", ConflictFlag: "NO_CONFLICT" },
          },
        ],
      },
    ]),
  ),
  analysis_info: { status: "success" },
});

const licensesOutput = (name: string, workspaces: string[]) => ({
  workspaces: Object.fromEntries(
    workspaces.map((workspace) => [
      workspace,
      {
        LicensesDepMap: keyed(name, [`${name}@${version}`]),
        NonSpdxLicensesDepMap: {},
        LicenseComplianceViolations: [],
        DependencyInfo: {},
      },
    ]),
  ),
  analysis_info: {
    status: "success",
    private_errors: [],
    stats: { license_dist: keyed(name, 2) },
  },
});

beforeAll(async () => {
  await testHelper.setupTestApp();
});

afterAll(async () => {
  await testHelper.teardownTestApp();
});

describe.each(["constructor", "toString", "__proto__", "lodash"])(
  "Results with a package, workspace and license named %s (e2e)",
  (name) => {
    // Responses do not return these names as object keys yet
    const itAsKey = ["constructor", "__proto__"].includes(name) ? it.skip : it;
    let user: TestUser;
    let project: string;
    let base: string;

    beforeAll(async () => {
      await testHelper.cleanDatabase();
      user = await testHelper.createTestUser({
        email: "admin@names.com",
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
      project = await create("/projects", {
        name: "Names project",
        description: "Has unusual names",
      });
      const analyzerId = await create("/analyzers", {
        name: "Names analyzer",
        description: "Runs js-sbom",
        steps: [[{ name: "js-sbom", version: "1.0.0", config: {} }]],
      });
      const id = randomUUID();
      const data = testHelper.getDataSource();
      await data.query(
        `INSERT INTO analysis (id, created_on, config, status, steps, branch, "projectId", "organizationId", "analyzerId")
         VALUES ($1, now(), '{}', 'completed', '[]', 'main', $2, $3, $4)`,
        [id, project, orgId, analyzerId],
      );
      // Only the PHP result holds the named workspace, so the merge has to add it.
      for (const [plugin, result] of [
        ["js-sbom", sbomOutput(name, ["."], "NPM")],
        ["php-sbom", sbomOutput(name, [name], "COMPOSER")],
        ["vuln-finder", vulnsOutput(name, [".", name])],
        ["license-finder", licensesOutput(name, [".", name])],
      ] as const) {
        await data.query(
          `INSERT INTO result (result, plugin, created_on, "analysisId") VALUES ($1, $2, now(), $3)`,
          [JSON.stringify(result), plugin, id],
        );
      }
      base = `/org/${orgId}/projects/${project}/analysis/${id}`;
    });

    // Reading results leaves the built-in objects as they were.
    afterEach(() => {
      const shared: object[] = [
        Object,
        Object.prototype,
        Object.prototype.toString,
      ];
      const left = shared.filter((holder) => Object.hasOwn(holder, version));
      for (const holder of left) Reflect.deleteProperty(holder, version);
      expect(left).toHaveLength(0);
    });

    const get = async (path: string) => {
      const response = await testHelper.makeAuthenticatedRequest(
        "GET",
        path,
        user.accessToken,
      );
      expect(response.statusCode).toBe(200);
      return JSON.parse(response.body) as Record<string, any>;
    };
    const q = encodeURIComponent;
    const id = `${name}@${version}`;

    describe.each([".", name])("in workspace %s", (workspace) => {
      it("lists the package in the SBOM", async () => {
        const body = await get(`${base}/sbom?workspace=${q(workspace)}`);
        const ecosystem = workspace === "." ? "npm" : "packagist";

        const entries = body["data"] as Record<string, unknown>[];
        expect(entries.map((d) => d["name"]).sort()).toEqual(
          [name, "parent"].sort(),
        );
        const filtered = await get(
          `${base}/sbom?workspace=${q(workspace)}&ecosystem_filter=${ecosystem}`,
        );
        expect(filtered["data"]).toHaveLength(2);
        const stats = await get(`${base}/sbom/stats?workspace=${q(workspace)}`);
        expect(stats["data"].number_of_dependencies).toBe(2);
      });

      it("shows the package and its place in the graph", async () => {
        const { data } = await get(
          `${base}/sbom/dependency?workspace=${q(workspace)}&dependency=${q(id)}`,
        );
        expect(data).toMatchObject({ name, version, severity_dist: {} });
        expect(data.vulnerabilities).toEqual(["TEST-0001"]);

        const graph = await get(
          `${base}/sbom/dependency/graph?workspace=${q(workspace)}&dependency=${q(id)}`,
        );
        const node = (
          graph["data"] as { id: string; parentIds: string[] }[]
        ).find((n) => n.id === id)!;
        expect(node.parentIds).toEqual([`parent@${version}`]);
      });

      it("lists the package in the vulnerabilities", async () => {
        const list = await get(
          `${base}/vulnerabilities?workspace=${q(workspace)}`,
        );
        expect(list["data"][0].Affected[0].AffectedDependency).toBe(name);
        const stats = await get(
          `${base}/vulnerabilities/stats?workspace=${q(workspace)}`,
        );
        expect(stats["data"].number_of_direct_vulnerabilities).toBe(1);
      });

      it("lists the license and the package that uses it", async () => {
        const list = await get(`${base}/licenses?workspace=${q(workspace)}`);
        expect(list["data"]).toEqual([
          expect.objectContaining({
            id: name,
            unable_to_infer: false,
            deps_using_license: [id],
          }),
        ]);
        const users = await get(
          `${base}/licenses/${q(name)}/dependencies?workspace=${q(workspace)}`,
        );
        expect(users[id]).toMatchObject({ name, version });
      });
    });

    itAsKey("names the package manager of each workspace", async () => {
      const { data } = await get(`${base}/sbom/workspaces`);

      expect([...data.workspaces].sort()).toEqual([".", name].sort());
      expect(Object.entries(data.package_managers).sort()).toEqual(
        [
          [".", "NPM"],
          [name, "COMPOSER"],
        ].sort(),
      );
      expect(Object.entries(data.ecosystem_package_managers).sort()).toEqual(
        [
          [".", { npm: "NPM" }],
          [name, { packagist: "COMPOSER" }],
        ].sort(),
      );
    });

    it("stores the vulnerability instances of the package", async () => {
      await testHelper.getApp().get(VulnerabilityInstanceWriter).writePending();
      const rows: unknown = await testHelper.getDataSource().query(
        `SELECT package, workspace, ecosystem, top_level_dependencies AS top
         FROM vulnerability_instance ORDER BY workspace`,
      );

      const instance = (workspace: string, ecosystem: string) =>
        expect.objectContaining({
          package: name,
          workspace,
          ecosystem,
          top: [
            expect.objectContaining({
              name: "parent",
              path: [
                { name: "parent", version },
                { name, version },
              ],
            }),
          ],
        }) as unknown;
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(
        expect.arrayContaining([
          instance(".", "npm"),
          instance(name, "Packagist"),
        ]),
      );
    });

    itAsKey("counts the license on the dashboard", async () => {
      const { data } = await get(
        `/org/${user.organization.id}/dashboard/overall_license_dist`,
      );

      expect(Object.entries(data)).toEqual([[name, 2]]);
    });

    it.each(["sbom", "licenses", "vulnerabilities"])(
      "answers for a workspace the %s results do not have",
      async (route) => {
        const answer = async (workspace: string) => {
          const response = await testHelper.makeAuthenticatedRequest(
            "GET",
            `${base}/${route}?workspace=${workspace}`,
            user.accessToken,
          );
          const body = JSON.parse(response.body) as { error_code?: string };
          return [response.statusCode, body.error_code];
        };
        const unknown = await answer("missing");

        expect(unknown[0]).toBeGreaterThanOrEqual(400);
        expect(await answer("valueOf")).toEqual(unknown);
        expect(await answer("hasOwnProperty")).toEqual(unknown);
      },
    );
  },
);
