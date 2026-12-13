import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "crypto";
import { readFileSync } from "fs";

// AES-256-GCM sizes: a 12-byte nonce, and a 16-byte tag appended to the ciphertext.
const NONCE_BYTES = 12;
const TAG_BYTES = 16;

// A stored secret: base64 nonce and ciphertext (GCM tag appended), and the id of the key used.
export interface EncryptedSecret {
  keyId: string;
  nonce: string;
  ciphertext: string;
}

// Neither SECRETS_ENCRYPTION_KEY nor the mounted key file is present.
export class SecretsKeyMissing extends Error {
  constructor() {
    super("SECRETS_ENCRYPTION_KEY is not set and no key file is mounted");
    this.name = "SecretsKeyMissing";
  }
}

// The configured key is not 64 hex characters (32 bytes).
export class SecretsKeyInvalid extends Error {
  constructor() {
    super("SECRETS_ENCRYPTION_KEY must be 64 hex characters");
    this.name = "SecretsKeyInvalid";
  }
}

// The value was tampered with, or belongs to another context.
export class SecretDecryptionFailed extends Error {
  constructor() {
    super("The secret cannot be decrypted");
    this.name = "SecretDecryptionFailed";
  }
}

// The value was sealed under a different key than the one configured.
export class SecretKeyMismatch extends Error {
  constructor(keyId: string) {
    super(`The secret was encrypted with key ${keyId}, not the configured key`);
    this.name = "SecretKeyMismatch";
  }
}

// Encrypts secrets at rest with AES-256-GCM, binding each value to a context such as its row.
export class SecretsCipher {
  private readonly keyId: string;

  private constructor(private readonly key: Buffer) {
    // The first 8 bytes of the key's SHA-256 name it without revealing it.
    this.keyId = createHash("sha256").update(key).digest("hex").slice(0, 16);
  }

  static fromKeyHex(hex: string): SecretsCipher {
    if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
      throw new SecretsKeyInvalid();
    }
    return new SecretsCipher(Buffer.from(hex, "hex"));
  }

  encrypt(plaintext: string, context: string): EncryptedSecret {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(Buffer.from(context, "utf8"));
    const body = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    return {
      keyId: this.keyId,
      nonce: nonce.toString("base64"),
      ciphertext: body.toString("base64"),
    };
  }

  // HMAC-SHA256 of message under a subkey derived for purpose, so signatures never reuse the key itself.
  sign(purpose: string, message: string): string {
    const subkey = createHmac("sha256", this.key).update(purpose).digest();
    return createHmac("sha256", subkey).update(message).digest("hex");
  }

  decrypt(value: EncryptedSecret, context: string): string {
    if (value.keyId !== this.keyId) {
      throw new SecretKeyMismatch(value.keyId);
    }
    const nonce = Buffer.from(value.nonce, "base64");
    const body = Buffer.from(value.ciphertext, "base64");
    if (nonce.length !== NONCE_BYTES || body.length < TAG_BYTES) {
      throw new SecretDecryptionFailed();
    }
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.key, nonce);
      decipher.setAAD(Buffer.from(context, "utf8"));
      decipher.setAuthTag(body.subarray(body.length - TAG_BYTES));
      return Buffer.concat([
        decipher.update(body.subarray(0, body.length - TAG_BYTES)),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      throw new SecretDecryptionFailed();
    }
  }
}

// Production mounts the key as a file, relative to the API's working directory like jwt/;
// dev and test set the variable.
const KEY_FILE = "secrets-key/key";

// Builds the cipher from SECRETS_ENCRYPTION_KEY, else from the mounted key file.
export function loadSecretsCipher(
  env: NodeJS.ProcessEnv = process.env,
  keyFile: string = KEY_FILE,
): SecretsCipher {
  const fromEnv = env["SECRETS_ENCRYPTION_KEY"];
  if (fromEnv !== undefined && fromEnv !== "") {
    return SecretsCipher.fromKeyHex(fromEnv.trim());
  }
  let fromFile: string;
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- the fixed key path, or a test's
    fromFile = readFileSync(keyFile, "utf8").trim();
  } catch {
    throw new SecretsKeyMissing();
  }
  return SecretsCipher.fromKeyHex(fromFile);
}
