import { PublicAPIError } from "src/types/error.types";

import type { PackageName } from "./update-group-patterns";
import type { UpdateEcosystem } from "./updates.types";

const errorMessages = {
  UpdateGroupOverlap:
    "A pattern of this group claims a package another update group already claims.",
  UpdateGroupNameTaken:
    "The organization already has an update group by this name.",
  UpdateGroupMemberHold:
    "This package belongs to an update group. Hold the whole group, or take the package out of the group first.",
} satisfies Record<string, string>;

/** Saving the group would put a package in two groups; names the package, its ecosystem and the other group. */
export class UpdateGroupOverlap extends PublicAPIError {
  static readonly errorCode = "UpdateGroupOverlap";
  static errorMessage = errorMessages[UpdateGroupOverlap.errorCode];
  static statusCode = 409;
  package_name: string;
  ecosystem: UpdateEcosystem;
  group_name: string;
  constructor(pkg: PackageName, groupName: string, cause?: unknown) {
    super(
      UpdateGroupOverlap.errorCode,
      `The ${pkg.ecosystem} package ${pkg.name} is already in the update group ${groupName}.`,
      UpdateGroupOverlap.statusCode,
      cause,
    );
    this.package_name = pkg.name;
    this.ecosystem = pkg.ecosystem;
    this.group_name = groupName;
  }
}

export class UpdateGroupNameTaken extends PublicAPIError {
  static readonly errorCode = "UpdateGroupNameTaken";
  static errorMessage = errorMessages[UpdateGroupNameTaken.errorCode];
  static statusCode = 409;
  constructor(cause?: unknown) {
    super(
      UpdateGroupNameTaken.errorCode,
      UpdateGroupNameTaken.errorMessage,
      UpdateGroupNameTaken.statusCode,
      cause,
    );
  }
}

/** A hold on one member of an update group; names the group. */
export class UpdateGroupMemberHold extends PublicAPIError {
  static readonly errorCode = "UpdateGroupMemberHold";
  static errorMessage = errorMessages[UpdateGroupMemberHold.errorCode];
  static statusCode = 409;
  group_name: string;
  constructor(packageName: string, groupName: string, cause?: unknown) {
    super(
      UpdateGroupMemberHold.errorCode,
      `The package ${packageName} belongs to the update group ${groupName}. Hold the whole group, or take the package out of the group first.`,
      UpdateGroupMemberHold.statusCode,
      cause,
    );
    this.group_name = groupName;
  }
}
