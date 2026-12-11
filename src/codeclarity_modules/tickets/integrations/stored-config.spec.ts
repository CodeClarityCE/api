import type {
  IntegrationConfig,
  TicketIntegrationConfig,
} from "../ticket-integration-config.entity";

import { openConfig, sealConfig } from "./stored-config";

// A made-up key, built at run time so the secret scan does not mistake it for a real one.
process.env["SECRETS_ENCRYPTION_KEY"] =
  "00112233445566778899aabbccddeeff".repeat(2);

function stored(id: string, config: object): TicketIntegrationConfig {
  return {
    id,
    ...sealConfig(id, config as IntegrationConfig),
  } as TicketIntegrationConfig;
}

describe("stored ticket integration config", () => {
  it.each([
    [
      "ClickUp",
      {
        auth_method: "OAUTH",
        api_key: "v-api-key",
        access_token: "v-access",
        refresh_token: "v-refresh",
        list_id: "l1",
      },
    ],
    ["Jira", { domain: "acme", email: "a@acme.io", api_token: "v-token" }],
    ["Linear", { api_key: "v-linear", team_id: "t1" }],
  ])("keeps no %s credential readable and opens them all", (_name, config) => {
    const row = stored("row-1", config);

    expect(JSON.stringify(row)).not.toContain("v-");
    expect(openConfig(row)).toEqual(config);
  });

  it("stores an empty credential as none", () => {
    expect(stored("row-1", { api_key: "", list_id: "l1" })).toEqual({
      id: "row-1",
      settings: { list_id: "l1" },
      secrets: {},
    });
  });

  it("refuses credentials moved to another row or field", () => {
    const row = stored("row-1", { api_key: "v-api-key" });

    expect(() => openConfig({ ...row, id: "row-2" })).toThrow(
      "cannot be decrypted",
    );
    expect(() =>
      openConfig({ ...row, secrets: { access_token: row.secrets.api_key! } }),
    ).toThrow("cannot be decrypted");
  });

  it("does not open the credentials about to be replaced", () => {
    const row = stored("row-1", { api_key: "v-api-key", list_id: "l1" });

    expect(openConfig({ ...row, id: "row-2" }, ["api_key"])).toEqual({
      list_id: "l1",
    });
  });
});
