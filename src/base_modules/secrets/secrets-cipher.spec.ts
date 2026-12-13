import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

import {
  loadSecretsCipher,
  SecretDecryptionFailed,
  SecretKeyMismatch,
  SecretsCipher,
  SecretsKeyInvalid,
  SecretsKeyMissing,
} from "./secrets-cipher";

// Made-up 32-byte keys, built at run time so the secret scan does not mistake them for real ones.
const HEX_A = "00112233445566778899aabbccddeeff".repeat(2);
const HEX_B = "ffeeddccbbaa99887766554433221100".repeat(2);

// Sealed by Go's crypto/cipher, so the API and the Go helper agree on the format.
const SHARED_VECTOR = {
  value: {
    keyId: "4773d12e2371bb93",
    nonce: "AAECAwQFBgcICQoL",
    ciphertext: "ZXOYVy494MKsSBvRR7AHWwFHM/M3Vc/HRQTfJqbH+wwh7w==",
  },
  context: "ai_scan_endpoint.key:42",
  plaintext: "sk-ant-test-vector",
};

describe("SecretsCipher", () => {
  it("decrypts what it encrypted for the same context", () => {
    const cipher = SecretsCipher.fromKeyHex(HEX_A);
    const sealed = cipher.encrypt(
      "sk-ant-test-value",
      "ai_scan_endpoint.key:1",
    );
    expect(sealed.ciphertext).not.toContain("sk-ant-test-value");
    expect(cipher.decrypt(sealed, "ai_scan_endpoint.key:1")).toBe(
      "sk-ant-test-value",
    );
  });

  it("refuses a value copied to another context", () => {
    const cipher = SecretsCipher.fromKeyHex(HEX_A);
    const sealed = cipher.encrypt(
      "sk-ant-test-value",
      "ai_scan_endpoint.key:1",
    );
    expect(() => cipher.decrypt(sealed, "ai_scan_endpoint.key:2")).toThrow(
      SecretDecryptionFailed,
    );
  });

  it("tags each value with the id of its key", () => {
    const sealed = SecretsCipher.fromKeyHex(HEX_A).encrypt("v", "ctx");
    expect(sealed.keyId).toBe("4773d12e2371bb93");
  });

  it("refuses a value sealed under another key", () => {
    const sealed = SecretsCipher.fromKeyHex(HEX_B).encrypt("v", "ctx");
    expect(() =>
      SecretsCipher.fromKeyHex(HEX_A).decrypt(sealed, "ctx"),
    ).toThrow(SecretKeyMismatch);
  });

  it.each([
    ["too short", "00112233"],
    ["not hex", "zz".repeat(32)],
    ["empty", ""],
  ])("refuses a key that is %s", (_label, hex) => {
    expect(() => SecretsCipher.fromKeyHex(hex)).toThrow(SecretsKeyInvalid);
  });

  it("decrypts the shared test vector", () => {
    expect(
      SecretsCipher.fromKeyHex(HEX_A).decrypt(
        SHARED_VECTOR.value,
        SHARED_VECTOR.context,
      ),
    ).toBe(SHARED_VECTOR.plaintext);
  });

  it("refuses a tampered value", () => {
    const body = Buffer.from(SHARED_VECTOR.value.ciphertext, "base64");
    body[0] = body[0]! ^ 1;
    const tampered = {
      ...SHARED_VECTOR.value,
      ciphertext: body.toString("base64"),
    };
    expect(() =>
      SecretsCipher.fromKeyHex(HEX_A).decrypt(tampered, SHARED_VECTOR.context),
    ).toThrow(SecretDecryptionFailed);
  });

  it.each([
    ["an empty nonce", ""],
    ["a short nonce", "AAEC"],
  ])("refuses a value with %s", (_label, nonce) => {
    const malformed = { ...SHARED_VECTOR.value, nonce };
    expect(() =>
      SecretsCipher.fromKeyHex(HEX_A).decrypt(malformed, SHARED_VECTOR.context),
    ).toThrow(SecretDecryptionFailed);
  });
});

describe("loadSecretsCipher", () => {
  const missingFile = join(tmpdir(), "no-such-secrets-key");

  it("reads the key from SECRETS_ENCRYPTION_KEY", () => {
    const cipher = loadSecretsCipher(
      { SECRETS_ENCRYPTION_KEY: HEX_A },
      missingFile,
    );
    expect(cipher.decrypt(SHARED_VECTOR.value, SHARED_VECTOR.context)).toBe(
      SHARED_VECTOR.plaintext,
    );
  });

  it("reads the key from the mounted key file when the variable is unset", () => {
    const file = join(mkdtempSync(join(tmpdir(), "secrets-key-")), "key");
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- a temp file this test made
    writeFileSync(file, `${HEX_A}\n`);
    const cipher = loadSecretsCipher({}, file);
    expect(cipher.decrypt(SHARED_VECTOR.value, SHARED_VECTOR.context)).toBe(
      SHARED_VECTOR.plaintext,
    );
  });

  it("fails when there is no key", () => {
    expect(() => loadSecretsCipher({}, missingFile)).toThrow(SecretsKeyMissing);
  });
});
