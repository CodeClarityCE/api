import { PublicAPIError } from "src/types/error.types";

/** An active exception already has this scope, vulnerability, package and version; names it. */
export class ExceptionAlreadyExists extends PublicAPIError {
  static readonly errorCode = "ExceptionAlreadyExists";
  static errorMessage =
    "An active exception with the same scope, vulnerability, package and version already exists.";
  static statusCode = 409;
  existing_id: string;
  constructor(existingId: string, cause?: unknown) {
    super(
      ExceptionAlreadyExists.errorCode,
      `The active exception ${existingId} already has this scope, vulnerability, package and version.`,
      ExceptionAlreadyExists.statusCode,
      cause,
    );
    this.existing_id = existingId;
  }
}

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
