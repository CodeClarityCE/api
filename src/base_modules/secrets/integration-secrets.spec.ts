import { ServiceUnavailableException } from "@nestjs/common";

import {
  openIntegrationSecret,
  sealIntegrationSecret,
  type SecretLocation,
} from "./integration-secrets";

// Made-up keys, built at run time so the secret scan does not mistake them for real ones.
const HEX_A = "00112233445566778899aabbccddeeff".repeat(2);
const HEX_B = "ffeeddccbbaa99887766554433221100".repeat(2);

const AT: SecretLocation = {
  table: "integration",
  field: "access_token",
  rowId: "6f1c0a52-3c1e-4c39-9a5b-0d6d2f0c7a11",
};

describe("integration secrets", () => {
  const savedKey = process.env["SECRETS_ENCRYPTION_KEY"];
  beforeEach(() => {
    process.env["SECRETS_ENCRYPTION_KEY"] = HEX_A;
  });
  afterAll(() => {
    if (savedKey === undefined) delete process.env["SECRETS_ENCRYPTION_KEY"];
    else process.env["SECRETS_ENCRYPTION_KEY"] = savedKey;
  });

  it("opens what it sealed for the same row and field", () => {
    const sealed = sealIntegrationSecret("glpat-test-token", AT);

    expect(JSON.stringify(sealed)).not.toContain("glpat-test-token");
    expect(openIntegrationSecret(sealed, AT)).toBe("glpat-test-token");
  });

  // The downloader's integration token test opens this same value, so both build the same context.
  it("opens the value the downloader's test opens", () => {
    const sealed = {
      keyId: "4773d12e2371bb93",
      nonce: "zNLbnMi2kQdAyAoT",
      ciphertext: "6Tv1n8+pKZx2DhLPr0iHR8dRzz4Hj96pU/ArJbClcya5",
    };

    expect(openIntegrationSecret(sealed, AT)).toBe("sealed-by-the-api");
  });

  it.each([
    ["another row", { rowId: "6f1c0a52-3c1e-4c39-9a5b-0d6d2f0c7a12" }],
    ["another field", { field: "refresh_token" }],
    ["another table", { table: "ticket_integration_config" }],
  ] as [string, Partial<SecretLocation>][])(
    "refuses a value moved to %s",
    (_where, moved) => {
      const sealed = sealIntegrationSecret("glpat-test-token", AT);

      expect(() => openIntegrationSecret(sealed, { ...AT, ...moved })).toThrow(
        ServiceUnavailableException,
      );
    },
  );

  it.each([
    ["another key", HEX_B, "not the configured key"],
    ["no key", "", "SECRETS_ENCRYPTION_KEY is not set"],
    ["a malformed key", "abc", "64 hex characters"],
  ])("with %s, names the problem and not the secret", (_what, key, reason) => {
    const sealed = sealIntegrationSecret("glpat-test-token", AT);
    process.env["SECRETS_ENCRYPTION_KEY"] = key;

    const open = (): string => openIntegrationSecret(sealed, AT);

    expect(open).toThrow(ServiceUnavailableException);
    expect(open).toThrow(reason);
    expect(open).not.toThrow("glpat-test-token");
  });
});
