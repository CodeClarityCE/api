import { packageKey } from "./published-versions";
import { UpdateEcosystem } from "./updates.types";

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

// The ecosystem a name not seen in any project most likely belongs to: Packagist names are vendor/name.
const ecosystemOfName = (name: string): UpdateEcosystem =>
  /^[^@][^/]*\/[^/]+$/.test(name)
    ? UpdateEcosystem.Packagist
    : UpdateEcosystem.Npm;

// By name, then ecosystem, in code-unit order so "@scope/x" sorts before "x".
function byNameThenEcosystem(a: PackageName, b: PackageName): number {
  const left = [a.name, a.ecosystem].join("\u0000");
  const right = [b.name, b.ecosystem].join("\u0000");
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** The first group, in the given order, whose patterns match the package's name in its ecosystem. */
export function groupOf<G extends UpdateGroupRef>(
  groups: G[],
  pkg: PackageName,
): G | null {
  return (
    groups.find((g) => g.patterns.some((p) => matchesPattern(p, pkg.name))) ??
    null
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
): { package: PackageName; group: UpdateGroupRef } | null {
  const rivals = others.filter((g) => g.id !== except);
  const literals = [...patterns, ...rivals.flatMap((g) => g.patterns)]
    .filter((p) => !/[*?]/.test(p))
    .map((name) => ({ ecosystem: ecosystemOfName(name), name }));
  const candidates = [
    ...new Map(
      [...packages, ...literals].map((p) => [
        packageKey(p.ecosystem, p.name),
        { ecosystem: p.ecosystem, name: p.name },
      ]),
    ).values(),
  ].sort(byNameThenEcosystem);
  for (const pkg of candidates) {
    if (!patterns.some((p) => matchesPattern(p, pkg.name))) continue;
    const group = groupOf(rivals, pkg);
    if (group) return { package: pkg, group };
  }
  // The same wildcard pattern in two groups claims the same packages.
  for (const pattern of patterns) {
    const group = rivals.find((g) =>
      g.patterns.some((p) => p.toLowerCase() === pattern.toLowerCase()),
    );
    if (group) {
      return {
        package: { ecosystem: ecosystemOfName(pattern), name: pattern },
        group,
      };
    }
  }
  return null;
}
