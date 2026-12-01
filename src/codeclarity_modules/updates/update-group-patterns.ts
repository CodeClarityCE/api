import { type UpdateEcosystem } from "./updates.types";

/** An update group as the list and the overlap check read it. */
export interface UpdateGroupRef {
  id: string;
  name: string;
  patterns: string[];
}

/** A package by ecosystem and name. */
export interface PackageName {
  ecosystem: UpdateEcosystem;
  name: string;
}

// "*" matches any run of characters, "?" one; the rest matches itself, ignoring case.
function patternRegExp(pattern: string): RegExp {
  const source = [...pattern]
    .map((c) => {
      if (c === "*") return ".*";
      if (c === "?") return ".";
      return c.replace(/[.+^${}()|[\]\\/-]/g, "\\$&");
    })
    .join("");
  // eslint-disable-next-line security/detect-non-literal-regexp -- every character is escaped above
  return new RegExp(`^${source}$`, "i");
}

/** True when the glob-style pattern matches the package name. */
export function matchesPattern(pattern: string, name: string): boolean {
  return patternRegExp(pattern).test(name);
}

/** The first group, in the given order, whose patterns match the package name. */
export function groupOf<G extends UpdateGroupRef>(
  groups: G[],
  name: string,
): G | null {
  return (
    groups.find((g) => g.patterns.some((p) => matchesPattern(p, name))) ?? null
  );
}

/**
 * The first package that `patterns` would claim while another group already claims it,
 * among the given packages and the literal names in either side's patterns.
 * Groups with the id `except` (the one being edited) are skipped.
 */
export function claimConflict(
  patterns: string[],
  others: UpdateGroupRef[],
  packages: PackageName[],
  except?: string,
): { package: string; group: UpdateGroupRef } | null {
  const rivals = others.filter((g) => g.id !== except);
  const literals = [...patterns, ...rivals.flatMap((g) => g.patterns)].filter(
    (p) => !/[*?]/.test(p),
  );
  const names = [
    ...new Set([...packages.map((p) => p.name), ...literals]),
  ].sort();
  for (const name of names) {
    if (!patterns.some((p) => matchesPattern(p, name))) continue;
    const group = groupOf(rivals, name);
    if (group) return { package: name, group };
  }
  // The same wildcard pattern in two groups claims the same packages.
  for (const pattern of patterns) {
    const group = rivals.find((g) =>
      g.patterns.some((p) => p.toLowerCase() === pattern.toLowerCase()),
    );
    if (group) return { package: pattern, group };
  }
  return null;
}
