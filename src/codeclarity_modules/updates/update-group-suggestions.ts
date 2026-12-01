import { packageKey } from "./published-versions";
import {
  claimConflict,
  groupOf,
  type PackageName,
  type UpdateGroupRef,
} from "./update-group-patterns";
import {
  type UpdateGroupSuggestion,
  UpdateGroupSuggestionSource,
} from "./update-group-suggestions.types";
import { UpdateEcosystem } from "./updates.types";

/** A declared package with the source repository the knowledge data gives it. */
export interface SuggestionCandidate extends PackageName {
  /** Normalized repository URL, null when unknown */
  repository: string | null;
}

// Scopes whose packages are unrelated to each other.
const IGNORED_SCOPES = new Set(["@types"]);

const scopeOf = (candidate: SuggestionCandidate): string | null => {
  if (candidate.ecosystem !== UpdateEcosystem.Npm) return null;
  const match = /^(@[^/]+)\//.exec(candidate.name);
  return match && !IGNORED_SCOPES.has(match[1]!.toLowerCase())
    ? match[1]!
    : null;
};

// Packages sharing one value, in name order, by that value.
function bucket(
  candidates: SuggestionCandidate[],
  valueOf: (c: SuggestionCandidate) => string | null,
): Map<string, string[]> {
  const buckets = new Map<string, Set<string>>();
  for (const c of candidates) {
    const value = valueOf(c);
    if (value === null) continue;
    const names = buckets.get(value) ?? new Set<string>();
    names.add(c.name);
    buckets.set(value, names);
  }
  return new Map(
    [...buckets].map(([value, names]) => [value, [...names].sort()]),
  );
}

/**
 * Candidate groups of two or more declared packages sharing an npm scope or a source repository.
 * Packages a group claims are left out, as are dismissed keys and repository suggestions a
 * scope suggestion already covers.
 */
export function suggestGroups(
  candidates: SuggestionCandidate[],
  groups: UpdateGroupRef[],
  dismissed: Set<string>,
): UpdateGroupSuggestion[] {
  const free = candidates.filter((c) => groupOf(groups, c) === null);
  const freeKeys = new Set(free.map((c) => packageKey(c.ecosystem, c.name)));

  const scopes = [...bucket(free, scopeOf)].map(([scope, packages]) => {
    // A wildcard would claim the scope's claimed packages too.
    const whole = candidates
      .filter((c) => scopeOf(c) === scope)
      .every((c) => freeKeys.has(packageKey(c.ecosystem, c.name)));
    return {
      key: `scope:${scope}`,
      source: UpdateGroupSuggestionSource.Scope,
      name: scope,
      patterns: whole ? [`${scope}/*`] : packages,
      packages,
    };
  });
  const repositories = [...bucket(free, (c) => c.repository)].map(
    ([url, packages]) => ({
      key: `repository:${url}`,
      source: UpdateGroupSuggestionSource.Repository,
      name: url.split("/").at(-1)!,
      patterns: packages,
      packages,
    }),
  );

  const kept = (s: UpdateGroupSuggestion): boolean =>
    s.packages.length >= 2 &&
    !dismissed.has(s.key) &&
    claimConflict(s.patterns, groups, candidates) === null;
  const scoped = scopes.filter(kept);
  const covered = (s: UpdateGroupSuggestion): boolean =>
    scoped.some((scope) => s.packages.every((p) => scope.packages.includes(p)));
  return [
    ...scoped,
    ...repositories.filter((s) => kept(s) && !covered(s)),
  ].sort(
    (a, b) =>
      b.packages.length - a.packages.length || a.name.localeCompare(b.name),
  );
}
