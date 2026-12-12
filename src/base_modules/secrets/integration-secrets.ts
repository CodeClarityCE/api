import { ServiceUnavailableException } from "@nestjs/common";

import { type EncryptedSecret, loadSecretsCipher } from "./secrets-cipher";

// Where a secret is stored. Each one opens only in the row and field it was sealed for.
export interface SecretLocation {
  table: "integration" | "ticket_integration_config";
  field: "access_token" | "refresh_token" | "api_key" | "api_token";
  rowId: string;
}

// The downloader builds the same string to open integration.access_token.
function secretContext({ table, field, rowId }: SecretLocation): string {
  return `${table}.${field}:${rowId}`;
}

// The cipher's errors name the key problem and never the secret.
function unavailable(location: SecretLocation, error: unknown): Error {
  const reason = error instanceof Error ? error.message : "unknown error";
  return new ServiceUnavailableException(
    `The integration's ${location.field} cannot be encrypted or decrypted: ${reason}. Ask your CodeClarity operator to check the encryption key, or enter the credentials again.`,
  );
}

/** @throws {ServiceUnavailableException} without a valid key */
export function sealIntegrationSecret(
  value: string,
  location: SecretLocation,
): EncryptedSecret {
  try {
    return loadSecretsCipher().encrypt(value, secretContext(location));
  } catch (error) {
    throw unavailable(location, error);
  }
}

/** @throws {ServiceUnavailableException} without the right key, or for a value of another row or field */
export function openIntegrationSecret(
  sealed: EncryptedSecret,
  location: SecretLocation,
): string {
  try {
    return loadSecretsCipher().decrypt(sealed, secretContext(location));
  } catch (error) {
    throw unavailable(location, error);
  }
}
