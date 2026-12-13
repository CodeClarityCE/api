import { SecretsCipher } from "../../base_modules/secrets/secrets-cipher";

import { recordDownloadToken } from "./ai-scan-record-token";

// The service checks the same vector (service-ai-scan internal/records/token_test.go); openssl made it.
describe("recordDownloadToken", () => {
  it("signs the vector the AI scan service verifies", () => {
    const cipher = SecretsCipher.fromKeyHex("11".repeat(32));
    expect(
      recordDownloadToken(
        cipher,
        "0b7f3c1e-5a2d-4c8e-9f10-2a3b4c5d6e7f",
        "7d9e8f1a-2b3c-4d5e-8f60-718293a4b5c6",
        new Date(1796558400 * 1000),
      ),
    ).toBe(
      "1796558400.1a6c91539ec05770f0ed178b7d4ce1dedb5fd47a6b2a5082e183773a4daf9f15",
    );
  });
});
