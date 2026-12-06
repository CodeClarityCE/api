import { PublicAPIError } from "src/types/error.types";

const errorMessages = {
  AiScansNotEnabled: "AI scans are not enabled on this instance.",
  NoFinishedAnalysis:
    "AI scans read the checkout of a finished analysis: run an analysis first.",
  AiScanNotActive: "This AI scan has already ended.",
  NotJavaScriptProject:
    "AI scans cover JavaScript and TypeScript projects only in the preview.",
  InvalidCheckpointDecision:
    "The decision does not fit this checkpoint: see decision_errors.",
  CheckpointAlreadyAnswered: "Someone already answered this checkpoint.",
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
