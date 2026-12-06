import type { SecretsCipher } from "../../base_modules/secrets/secrets-cipher";

// Must match service-ai-scan's internal/records purpose label.
const PURPOSE = "codeclarity ai-scan record download v1";

// A token that lets the API fetch one scan's record from the AI scan service until exp.
export function recordDownloadToken(
  cipher: SecretsCipher,
  orgId: string,
  scanId: string,
  exp: Date,
): string {
  const unix = Math.floor(exp.getTime() / 1000).toString();
  return `${unix}.${cipher.sign(PURPOSE, `${orgId}.${scanId}.${unix}`)}`;
}
