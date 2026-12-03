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
