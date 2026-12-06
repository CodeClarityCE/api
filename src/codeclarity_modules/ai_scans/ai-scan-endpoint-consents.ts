import { In, type Repository } from "typeorm";

import { CONSENT_TEXT_VERSION } from "./ai-scan-consent";
import type { AiScanEndpoint } from "./ai-scan-endpoint.entity";
import {
  AiScanConsentState,
  type AiScanConsentView,
} from "./ai-scan-endpoint.types";
import type { AiScanEndpointConsent } from "./ai-scan-endpoint-consent.entity";

/** The reason a hosted endpoint's scans stop when its consent is withdrawn. */
export const CONSENT_WITHDRAWN = "Consent withdrawn.";

/** Each endpoint's latest consent, with who gave and withdrew it. */
export async function latestConsents(
  consents: Repository<AiScanEndpointConsent>,
  endpointIds: string[],
): Promise<Map<string, AiScanEndpointConsent>> {
  if (endpointIds.length === 0) return new Map();
  const rows = await consents.find({
    where: { endpoint: { id: In(endpointIds) } },
    relations: { endpoint: true, given_by: true, withdrawn_by: true },
    order: { given_on: "DESC" },
  });
  const latest = new Map<string, AiScanEndpointConsent>();
  for (const row of rows) {
    if (!latest.has(row.endpoint.id)) latest.set(row.endpoint.id, row);
  }
  return latest;
}

/** Whether a hosted endpoint's scans may start under its latest consent. */
export function consentState(
  e: AiScanEndpoint,
  c: AiScanEndpointConsent | undefined,
): AiScanConsentState {
  // A consent covers only the provider, model and base URL it was given for.
  if (
    c?.provider !== String(e.kind) ||
    c.model !== e.model ||
    c.base_url !== e.base_url
  ) {
    return AiScanConsentState.MISSING;
  }
  if (c.withdrawn_on !== null) return AiScanConsentState.WITHDRAWN;
  if (c.text_version < CONSENT_TEXT_VERSION) {
    return AiScanConsentState.NEEDS_RENEWAL;
  }
  return AiScanConsentState.GIVEN;
}

const fullName = (
  u?: { first_name: string; last_name: string } | null,
): string | null => (u ? `${u.first_name} ${u.last_name}` : null);

export function consentView(c: AiScanEndpointConsent): AiScanConsentView {
  return {
    id: c.id,
    given_by: fullName(c.given_by),
    given_on: c.given_on,
    provider: c.provider,
    model: c.model,
    base_url: c.base_url,
    text_version: c.text_version,
    text_hash: c.text_hash,
    withdrawn_on: c.withdrawn_on,
    withdrawn_by: fullName(c.withdrawn_by),
  };
}
