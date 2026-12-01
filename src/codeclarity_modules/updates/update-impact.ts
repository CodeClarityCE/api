import type { VersionFacts } from "./package-facts";
import { ImpactLevel, ImpactReason, VersionJump } from "./updates.types";

/** What one workspace's update tells about its impact. */
export interface ImpactSignals {
  dev: boolean;
  jump: VersionJump;
  /** Undefined when the knowledge data lacks the version */
  resolved: VersionFacts | undefined;
  target: VersionFacts | undefined;
  /** A known vulnerability affects the target version */
  vulnerable_target: boolean;
}

interface ImpactRule {
  reason: ImpactReason;
  level: ImpactLevel;
  applies: (signals: ImpactSignals) => boolean;
}

/** Direct dependencies the target declares that the resolved version does not. */
export function newDependencies({ resolved, target }: ImpactSignals): string[] {
  if (!resolved || !target) return [];
  const before = new Set(resolved.dependencies);
  return target.dependencies.filter((name) => !before.has(name));
}

const licenseChanged = ({ resolved, target }: ImpactSignals): boolean =>
  resolved?.license !== undefined &&
  target?.license !== undefined &&
  resolved.license !== target.license;

// The npm importer records `has_install_script`; a version without it gives no signal.
const addsInstallScripts = ({ resolved, target }: ImpactSignals): boolean =>
  resolved?.extra["has_install_script"] === false &&
  target?.extra["has_install_script"] === true;

/** Each reason with the level it sets, high to low; a new signal is one more entry. */
const IMPACT_RULES: ImpactRule[] = [
  {
    reason: ImpactReason.MajorJump,
    level: ImpactLevel.High,
    applies: (s) => !s.dev && s.jump === VersionJump.Major,
  },
  {
    reason: ImpactReason.LicenseChange,
    level: ImpactLevel.High,
    applies: licenseChanged,
  },
  {
    reason: ImpactReason.InstallScripts,
    level: ImpactLevel.High,
    applies: addsInstallScripts,
  },
  {
    reason: ImpactReason.VulnerableTarget,
    level: ImpactLevel.High,
    applies: (s) => s.vulnerable_target,
  },
  {
    reason: ImpactReason.MinorJump,
    level: ImpactLevel.Review,
    applies: (s) => !s.dev && s.jump === VersionJump.Minor,
  },
  {
    reason: ImpactReason.NewDependencies,
    level: ImpactLevel.Review,
    applies: (s) => newDependencies(s).length > 0,
  },
  {
    reason: ImpactReason.PatchJump,
    level: ImpactLevel.Low,
    applies: (s) => !s.dev && s.jump === VersionJump.Patch,
  },
  {
    reason: ImpactReason.DevOnly,
    level: ImpactLevel.Low,
    applies: (s) => s.dev,
  },
];

const LEVEL_ORDER = [ImpactLevel.Low, ImpactLevel.Review, ImpactLevel.High];

/** The highest level any workspace reaches, with every reason that applies, high to low. */
export function impactOf(signals: ImpactSignals[]): {
  impact: ImpactLevel;
  impact_reasons: ImpactReason[];
} {
  const rank = (rule: ImpactRule): number => LEVEL_ORDER.indexOf(rule.level);
  // A stable sort keeps the table order within a level.
  const applying = IMPACT_RULES.filter((rule) =>
    signals.some(rule.applies),
  ).sort((a, b) => rank(b) - rank(a));
  return {
    impact: applying[0]?.level ?? ImpactLevel.Low,
    impact_reasons: applying.map((rule) => rule.reason),
  };
}
