import {
  openIntegrationSecret,
  sealIntegrationSecret,
  type SecretLocation,
} from "src/base_modules/secrets/integration-secrets";

import {
  CREDENTIAL_FIELDS,
  type CredentialField,
  type IntegrationConfig,
  type TicketIntegrationConfig,
} from "../ticket-integration-config.entity";

type StoredConfig = Pick<TicketIntegrationConfig, "settings" | "secrets">;

function location(rowId: string, field: CredentialField): SecretLocation {
  return { table: "ticket_integration_config", field, rowId };
}

// Splits a provider config into its plain settings and its sealed credentials.
export function sealConfig(
  rowId: string,
  config: IntegrationConfig,
): StoredConfig {
  const settings: Record<string, unknown> = { ...config };
  const secrets: StoredConfig["secrets"] = {};
  for (const field of CREDENTIAL_FIELDS) {
    const value = settings[field];
    delete settings[field];
    if (typeof value === "string" && value !== "") {
      secrets[field] = sealIntegrationSecret(value, location(rowId, field));
    }
  }
  return { settings, secrets };
}

// The provider config of a row, with its credentials decrypted, except those named in skip.
export function openConfig(
  row: TicketIntegrationConfig,
  skip: string[] = [],
): IntegrationConfig {
  const config: Record<string, unknown> = { ...row.settings };
  for (const field of CREDENTIAL_FIELDS) {
    const sealed = row.secrets[field];
    if (sealed && !skip.includes(field)) {
      config[field] = openIntegrationSecret(sealed, location(row.id, field));
    }
  }
  return config as unknown as IntegrationConfig;
}
