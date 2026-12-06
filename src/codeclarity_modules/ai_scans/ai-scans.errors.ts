import { PublicAPIError } from "src/types/error.types";

const errorMessages = {
  AiScansNotEnabled: "AI scans are not enabled on this instance.",
  NoFinishedAnalysis:
    "AI scans read the checkout of a finished analysis: run an analysis first.",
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
