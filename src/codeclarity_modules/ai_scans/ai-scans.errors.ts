import { PublicAPIError } from "src/types/error.types";

import type { AiScanStatus } from "./ai-scans.types";

/** An active scan a refused start names, so the user can open it. */
export interface ActiveAiScan {
  id: string;
  status: AiScanStatus;
  project_id: string;
  project_name: string;
  created_on: string;
}

const errorMessages = {
  AiScansNotEnabled: "AI scans are not turned on for this organization.",
  NoFinishedAnalysis:
    "AI scans read the checkout of a finished analysis: run an analysis first.",
  AiScanNotActive: "This AI scan has already ended.",
  AiScanHypothesisNotQueued:
    "Only a hypothesis being investigated or waiting for its turn can be skipped.",
  NotJavaScriptProject:
    "AI scans cover JavaScript and TypeScript projects only in the preview.",
  InvalidCheckpointDecision:
    "The decision does not fit this checkpoint: see decision_errors.",
  CheckpointAlreadyAnswered: "Someone already answered this checkpoint.",
  ReviewStatementRequired:
    "False positive and Accepted risk need a statement saying why.",
  InvalidReviewExpiry:
    "Accepted risk needs an expiry in the future, at most 365 days ahead.",
  AiScanRecordDeleted:
    "This scan's record was deleted after the retention period; its findings and decisions are kept.",
  AiScanRecordsUnavailable:
    "Scan records cannot be downloaded right now: the AI scan service is not reachable.",
  AiScanEndpointAddressNotAllowed:
    "The base URL resolves to a private, loopback or link-local address; the operator must list its host in AI_SCAN_ALLOWED_PRIVATE_HOSTS.",
  AiScanEndpointUnavailable:
    "This endpoint is removed or fails its check: choose another or test it again.",
  AiScanEndpointConsentRequired:
    "Scans on a hosted endpoint need an ADMIN's recorded consent to send code to the provider.",
  AiScanEndpointConsentMissing:
    "Saving a hosted endpoint, or changing its kind, model or base URL, needs an ADMIN's consent in the same request.",
  AiScanConsentOutdated:
    "The consent text has changed: read it again and consent to the current version.",
  AiScanHostedNotAllowed:
    "This project does not allow AI scans on hosted endpoints: choose a local endpoint.",
  AiScanPriceTableRequired:
    "There are no shipped prices for this model: enter its price table.",
  AiScanEndpointIncomplete:
    "A hosted endpoint needs an API key and a maximum cost per scan.",
  AiScanEndpointKeyRequired:
    "Enter the API key again: a stored key is only sent to the base URL it was saved with.",
  AiScanSecretsUnavailable:
    "Hosted endpoint keys cannot be stored or read: the operator has not set SECRETS_ENCRYPTION_KEY.",
  AiScanProjectBusy:
    "This project already has an active AI scan: open it, or stop it first.",
  AiScanOrgLimitReached:
    "The organization has as many active AI scans as it may run at once: wait for one to end, or stop one.",
} satisfies Record<string, string>;

export class AiScansNotEnabled extends PublicAPIError {
  static readonly errorCode = "AiScansNotEnabled";
  static errorMessage = errorMessages[AiScansNotEnabled.errorCode];
  static statusCode = 403;
  constructor(cause?: unknown) {
    super(
      AiScansNotEnabled.errorCode,
      AiScansNotEnabled.errorMessage,
      AiScansNotEnabled.statusCode,
      cause,
    );
  }
}

export class NoFinishedAnalysis extends PublicAPIError {
  static readonly errorCode = "NoFinishedAnalysis";
  static errorMessage = errorMessages[NoFinishedAnalysis.errorCode];
  static statusCode = 409;
  constructor(cause?: unknown) {
    super(
      NoFinishedAnalysis.errorCode,
      NoFinishedAnalysis.errorMessage,
      NoFinishedAnalysis.statusCode,
      cause,
    );
  }
}

export class NotJavaScriptProject extends PublicAPIError {
  static readonly errorCode = "NotJavaScriptProject";
  static errorMessage = errorMessages[NotJavaScriptProject.errorCode];
  static statusCode = 409;
  constructor(cause?: unknown) {
    super(
      NotJavaScriptProject.errorCode,
      NotJavaScriptProject.errorMessage,
      NotJavaScriptProject.statusCode,
      cause,
    );
  }
}

export class ReviewStatementRequired extends PublicAPIError {
  static readonly errorCode = "ReviewStatementRequired";
  static errorMessage = errorMessages[ReviewStatementRequired.errorCode];
  static statusCode = 400;
  constructor(cause?: unknown) {
    super(
      ReviewStatementRequired.errorCode,
      ReviewStatementRequired.errorMessage,
      ReviewStatementRequired.statusCode,
      cause,
    );
  }
}

export class InvalidReviewExpiry extends PublicAPIError {
  static readonly errorCode = "InvalidReviewExpiry";
  static errorMessage = errorMessages[InvalidReviewExpiry.errorCode];
  static statusCode = 400;
  constructor(cause?: unknown) {
    super(
      InvalidReviewExpiry.errorCode,
      InvalidReviewExpiry.errorMessage,
      InvalidReviewExpiry.statusCode,
      cause,
    );
  }
}

export class AiScanNotActive extends PublicAPIError {
  static readonly errorCode = "AiScanNotActive";
  static errorMessage = errorMessages[AiScanNotActive.errorCode];
  static statusCode = 409;
  constructor(cause?: unknown) {
    super(
      AiScanNotActive.errorCode,
      AiScanNotActive.errorMessage,
      AiScanNotActive.statusCode,
      cause,
    );
  }
}

export class InvalidCheckpointDecision extends PublicAPIError {
  static readonly errorCode = "InvalidCheckpointDecision";
  static errorMessage = errorMessages[InvalidCheckpointDecision.errorCode];
  static statusCode = 400;
  constructor(
    readonly decisionErrors: string[],
    cause?: unknown,
  ) {
    super(
      InvalidCheckpointDecision.errorCode,
      InvalidCheckpointDecision.errorMessage,
      InvalidCheckpointDecision.statusCode,
      cause,
    );
  }
}

export class AiScanHypothesisNotQueued extends PublicAPIError {
  static readonly errorCode = "AiScanHypothesisNotQueued";
  static errorMessage = errorMessages[AiScanHypothesisNotQueued.errorCode];
  static statusCode = 409;
  constructor(cause?: unknown) {
    super(
      AiScanHypothesisNotQueued.errorCode,
      AiScanHypothesisNotQueued.errorMessage,
      AiScanHypothesisNotQueued.statusCode,
      cause,
    );
  }
}

export class CheckpointAlreadyAnswered extends PublicAPIError {
  static readonly errorCode = "CheckpointAlreadyAnswered";
  static errorMessage = errorMessages[CheckpointAlreadyAnswered.errorCode];
  static statusCode = 409;
  constructor(
    readonly answeredBy: { id: string; name: string } | null,
    readonly answeredOn: Date | null,
    cause?: unknown,
  ) {
    super(
      CheckpointAlreadyAnswered.errorCode,
      CheckpointAlreadyAnswered.errorMessage,
      CheckpointAlreadyAnswered.statusCode,
      cause,
    );
  }
}

export class AiScanRecordDeleted extends PublicAPIError {
  static readonly errorCode = "AiScanRecordDeleted";
  static errorMessage = errorMessages[AiScanRecordDeleted.errorCode];
  static statusCode = 410;
  constructor(cause?: unknown) {
    super(
      AiScanRecordDeleted.errorCode,
      AiScanRecordDeleted.errorMessage,
      AiScanRecordDeleted.statusCode,
      cause,
    );
  }
}

export class AiScanRecordsUnavailable extends PublicAPIError {
  static readonly errorCode = "AiScanRecordsUnavailable";
  static errorMessage = errorMessages[AiScanRecordsUnavailable.errorCode];
  static statusCode = 503;
  constructor(cause?: unknown) {
    super(
      AiScanRecordsUnavailable.errorCode,
      AiScanRecordsUnavailable.errorMessage,
      AiScanRecordsUnavailable.statusCode,
      cause,
    );
  }
}

export class AiScanEndpointAddressNotAllowed extends PublicAPIError {
  static readonly errorCode = "AiScanEndpointAddressNotAllowed";
  static errorMessage =
    errorMessages[AiScanEndpointAddressNotAllowed.errorCode];
  static statusCode = 400;
  constructor(cause?: unknown) {
    super(
      AiScanEndpointAddressNotAllowed.errorCode,
      AiScanEndpointAddressNotAllowed.errorMessage,
      AiScanEndpointAddressNotAllowed.statusCode,
      cause,
    );
  }
}

export class AiScanEndpointUnavailable extends PublicAPIError {
  static readonly errorCode = "AiScanEndpointUnavailable";
  static errorMessage = errorMessages[AiScanEndpointUnavailable.errorCode];
  static statusCode = 409;
  constructor(cause?: unknown) {
    super(
      AiScanEndpointUnavailable.errorCode,
      AiScanEndpointUnavailable.errorMessage,
      AiScanEndpointUnavailable.statusCode,
      cause,
    );
  }
}

export class AiScanEndpointConsentRequired extends PublicAPIError {
  static readonly errorCode = "AiScanEndpointConsentRequired";
  static errorMessage = errorMessages[AiScanEndpointConsentRequired.errorCode];
  static statusCode = 409;
  constructor(cause?: unknown) {
    super(
      AiScanEndpointConsentRequired.errorCode,
      AiScanEndpointConsentRequired.errorMessage,
      AiScanEndpointConsentRequired.statusCode,
      cause,
    );
  }
}

export class AiScanProjectBusy extends PublicAPIError {
  static readonly errorCode = "AiScanProjectBusy";
  static errorMessage = errorMessages[AiScanProjectBusy.errorCode];
  static statusCode = 409;
  constructor(
    readonly activeScans: ActiveAiScan[],
    cause?: unknown,
  ) {
    super(
      AiScanProjectBusy.errorCode,
      AiScanProjectBusy.errorMessage,
      AiScanProjectBusy.statusCode,
      cause,
    );
  }
}

export class AiScanPriceTableRequired extends PublicAPIError {
  static readonly errorCode = "AiScanPriceTableRequired";
  static errorMessage = errorMessages[AiScanPriceTableRequired.errorCode];
  static statusCode = 400;
  constructor(cause?: unknown) {
    super(
      AiScanPriceTableRequired.errorCode,
      AiScanPriceTableRequired.errorMessage,
      AiScanPriceTableRequired.statusCode,
      cause,
    );
  }
}

export class AiScanEndpointKeyRequired extends PublicAPIError {
  static readonly errorCode = "AiScanEndpointKeyRequired";
  static errorMessage = errorMessages[AiScanEndpointKeyRequired.errorCode];
  static statusCode = 400;
  constructor(cause?: unknown) {
    super(
      AiScanEndpointKeyRequired.errorCode,
      AiScanEndpointKeyRequired.errorMessage,
      AiScanEndpointKeyRequired.statusCode,
      cause,
    );
  }
}

export class AiScanEndpointIncomplete extends PublicAPIError {
  static readonly errorCode = "AiScanEndpointIncomplete";
  static errorMessage = errorMessages[AiScanEndpointIncomplete.errorCode];
  static statusCode = 400;
  constructor(cause?: unknown) {
    super(
      AiScanEndpointIncomplete.errorCode,
      AiScanEndpointIncomplete.errorMessage,
      AiScanEndpointIncomplete.statusCode,
      cause,
    );
  }
}

export class AiScanSecretsUnavailable extends PublicAPIError {
  static readonly errorCode = "AiScanSecretsUnavailable";
  static errorMessage = errorMessages[AiScanSecretsUnavailable.errorCode];
  static statusCode = 503;
  constructor(cause?: unknown) {
    super(
      AiScanSecretsUnavailable.errorCode,
      AiScanSecretsUnavailable.errorMessage,
      AiScanSecretsUnavailable.statusCode,
      cause,
    );
  }
}

export class AiScanOrgLimitReached extends PublicAPIError {
  static readonly errorCode = "AiScanOrgLimitReached";
  static errorMessage = errorMessages[AiScanOrgLimitReached.errorCode];
  static statusCode = 409;
  constructor(
    readonly activeScans: ActiveAiScan[],
    cause?: unknown,
  ) {
    super(
      AiScanOrgLimitReached.errorCode,
      AiScanOrgLimitReached.errorMessage,
      AiScanOrgLimitReached.statusCode,
      cause,
    );
  }
}

export class AiScanEndpointConsentMissing extends PublicAPIError {
  static readonly errorCode = "AiScanEndpointConsentMissing";
  static errorMessage = errorMessages[AiScanEndpointConsentMissing.errorCode];
  static statusCode = 400;
  constructor(cause?: unknown) {
    super(
      AiScanEndpointConsentMissing.errorCode,
      AiScanEndpointConsentMissing.errorMessage,
      AiScanEndpointConsentMissing.statusCode,
      cause,
    );
  }
}

export class AiScanConsentOutdated extends PublicAPIError {
  static readonly errorCode = "AiScanConsentOutdated";
  static errorMessage = errorMessages[AiScanConsentOutdated.errorCode];
  static statusCode = 400;
  constructor(cause?: unknown) {
    super(
      AiScanConsentOutdated.errorCode,
      AiScanConsentOutdated.errorMessage,
      AiScanConsentOutdated.statusCode,
      cause,
    );
  }
}

export class AiScanHostedNotAllowed extends PublicAPIError {
  static readonly errorCode = "AiScanHostedNotAllowed";
  static errorMessage = errorMessages[AiScanHostedNotAllowed.errorCode];
  static statusCode = 409;
  constructor(cause?: unknown) {
    super(
      AiScanHostedNotAllowed.errorCode,
      AiScanHostedNotAllowed.errorMessage,
      AiScanHostedNotAllowed.statusCode,
      cause,
    );
  }
}
