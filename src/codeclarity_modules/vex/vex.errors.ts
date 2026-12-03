import { PublicAPIError } from "src/types/error.types";

/** The project has no current analysis, or the named one has no stored vulnerability results. */
export class VexAnalysisNotAvailable extends PublicAPIError {
  static readonly errorCode = "VexAnalysisNotAvailable";
  static errorMessage =
    "The project has no analysis with stored vulnerability results to state.";
  static statusCode = 409;
  constructor(cause?: unknown) {
    super(
      VexAnalysisNotAvailable.errorCode,
      VexAnalysisNotAvailable.errorMessage,
      VexAnalysisNotAvailable.statusCode,
      cause,
    );
  }
}
