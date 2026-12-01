import { satisfies, validRange } from "semver";

import { UpdateEcosystem } from "./updates.types";

// Constraints that point outside the registry: workspaces, paths, git and URLs, aliases.
const NON_REGISTRY =
  /^(workspace|file|link|portal|git|git\+[a-z]+|https?|github|gitlab|bitbucket|npm):/i;

/** True when the declared constraint names a registry version range, not a path, URL or workspace. */
export const fromRegistry = (constraint: string | null): boolean =>
  constraint === null || !NON_REGISTRY.test(constraint.trim());

// One composer constraint term as a node-semver range.
function composerTerm(term: string): string {
  const value = term.replace(/@[a-z]+$/i, "").replace(/^v/i, "");
  // "~1.2" allows every later minor of 1, unlike npm's tilde.
  const tilde = /^~\s*v?(\d+)\.(\d+)$/.exec(value);
  if (tilde) return `>=${tilde[1]}.${tilde[2]}.0 <${Number(tilde[1]) + 1}.0.0`;
  return value.replace(/^([<>=!]+)\s*v/i, "$1");
}

// A composer constraint as a node-semver range: "," and spaces are AND, "|" and "||" are OR.
function composerRange(constraint: string): string {
  return constraint
    .split(/\|\|?/)
    .map((alternative) =>
      alternative
        .replace(/,/g, " ")
        .replace(/([<>=!~^]+)\s+/g, "$1")
        .split(/\s+/)
        .filter(Boolean)
        .map(composerTerm)
        .join(" "),
    )
    .join(" || ");
}

/** True when `version` satisfies the constraint the workspace declares; false when it does not parse. */
export function satisfiesConstraint(
  ecosystem: UpdateEcosystem,
  constraint: string | null,
  version: string,
): boolean {
  if (constraint === null || constraint.trim() === "") return false;
  const range =
    ecosystem === UpdateEcosystem.Packagist
      ? composerRange(constraint.trim())
      : constraint.trim();
  if (validRange(range, { loose: true }) === null) return false;
  return satisfies(version.replace(/^v/i, ""), range, { loose: true });
}
