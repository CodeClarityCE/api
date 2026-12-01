import { parse, type SemVer } from "semver";

import {
  compareVersions,
  inCurrentMajor,
} from "src/codeclarity_modules/remediations/fix-versions";

import { UpdateTargetKind, VersionJump } from "./updates.types";

/** One day in milliseconds. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** One version of a package and when the registry says it was published. */
export interface PublishedVersion {
  version: string;
  /** Null when the registry gave no date */
  published_on: Date | null;
}

/** What every target computation reads: the resolved version, the package's versions, the minimum age and now. */
export interface ReleaseContext {
  resolved: string;
  versions: PublishedVersion[];
  minimumAgeDays: number;
  now: Date;
}

/** A version an update can go to, with its dates. */
export interface UpdateTarget {
  kind: UpdateTargetKind;
  version: string;
  published_on: Date;
  eligible_on: Date;
}

// A release version (no prerelease), or null when it does not parse.
const release = (value: string): SemVer | null => {
  const parsed = parse(value.replace(/^v/i, ""), { loose: true });
  return parsed?.prerelease.length === 0 ? parsed : null;
};

/** True when the version parses as a release, so it can be compared and offered. */
export const isRelease = (value: string): boolean => release(value) !== null;

/** When a version published on `published` passes a minimum release age of `days`. */
export const eligibleOn = (published: Date, days: number): Date =>
  new Date(published.getTime() + days * DAY_MS);

/**
 * The releases later than `resolved` that have a publish date, with when each becomes eligible, oldest first.
 * Prereleases, versions that do not parse and versions with no date are left out.
 */
export function newerReleases({
  resolved,
  versions,
  minimumAgeDays,
}: ReleaseContext): Omit<UpdateTarget, "kind">[] {
  return versions
    .filter(
      (v): v is { version: string; published_on: Date } =>
        v.published_on !== null &&
        isRelease(v.version) &&
        compareVersions(v.version, resolved) > 0,
    )
    .map((v) => ({
      version: v.version,
      published_on: v.published_on,
      eligible_on: eligibleOn(v.published_on, minimumAgeDays),
    }))
    .sort((a, b) => compareVersions(a.version, b.version));
}

/**
 * Up to two targets for a resolved version: the newest eligible release in its major,
 * and the newest eligible release overall when that is in a later major.
 */
export function updateTargets(context: ReleaseContext): UpdateTarget[] {
  const { resolved, now } = context;
  if (!isRelease(resolved)) return [];
  const eligible = newerReleases(context).filter((v) => v.eligible_on <= now);
  const sameMajor = eligible.filter((v) => inCurrentMajor(resolved, v.version));
  const targets: UpdateTarget[] = [];
  const inMajor = sameMajor.at(-1);
  if (inMajor) targets.push({ kind: UpdateTargetKind.SameMajor, ...inMajor });
  const overall = eligible.at(-1);
  if (overall && !inCurrentMajor(resolved, overall.version)) {
    targets.push({ kind: UpdateTargetKind.Latest, ...overall });
  }
  return targets;
}

/** How far `target` is from `resolved`, with 0.x minors and 0.0.x patches counting as majors. */
export function versionJump(resolved: string, target: string): VersionJump {
  if (!inCurrentMajor(resolved, target)) return VersionJump.Major;
  return release(resolved)?.minor === release(target)?.minor
    ? VersionJump.Patch
    : VersionJump.Minor;
}

const JUMP_ORDER = [VersionJump.Patch, VersionJump.Minor, VersionJump.Major];

/** The largest of the jumps. */
export const largestJump = (jumps: VersionJump[]): VersionJump =>
  JUMP_ORDER[Math.max(...jumps.map((j) => JUMP_ORDER.indexOf(j)))]!;
