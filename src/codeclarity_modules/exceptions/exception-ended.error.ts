import { PublicAPIError } from "src/types/error.types";

/** The exception was revoked or has expired, so it can no longer be edited or revoked. */
export class ExceptionEnded extends PublicAPIError {
  static readonly errorCode = "ExceptionEnded";
  static errorMessage =
    "This exception has ended (revoked or expired) and can no longer be changed.";
  static statusCode = 409;
  constructor(cause?: unknown) {
    super(
      ExceptionEnded.errorCode,
      ExceptionEnded.errorMessage,
      ExceptionEnded.statusCode,
      cause,
    );
  }
}
