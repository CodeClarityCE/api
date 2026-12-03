/** How far ahead an accepted risk may expire; the frontend's exception-rules.ts copies it. */
export const ACCEPTED_RISK_MAX_DAYS = 365;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Why `expiresOn` is refused, or null when it is allowed: it must be in the
 * future, and an accepted risk must expire at most 365 days ahead.
 */
export function expiryProblem(
  acceptedRisk: boolean,
  expiresOn: Date | null,
  now: Date = new Date(),
): string | null {
  if (expiresOn === null) {
    return acceptedRisk ? "expires_on is required for accepted_risk" : null;
  }
  if (expiresOn.getTime() <= now.getTime()) {
    return "expires_on must be in the future";
  }
  if (
    acceptedRisk &&
    expiresOn.getTime() > now.getTime() + ACCEPTED_RISK_MAX_DAYS * DAY_MS
  ) {
    return `expires_on must be at most ${ACCEPTED_RISK_MAX_DAYS} days ahead for accepted_risk`;
  }
  return null;
}
