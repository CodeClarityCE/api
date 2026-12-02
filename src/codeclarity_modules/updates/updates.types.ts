import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from "class-validator";

import {
  type Host,
  SOURCE_HOSTS,
  SourceChangesBasis,
  type SourceChangesLink,
} from "src/codeclarity_modules/vulnerability_instances/diff-links";

/** Which list of available updates to read. */
export enum UpdatesTab {
  Eligible = "eligible",
  /** Updates whose newer versions are all younger than the minimum release age */
  TooNew = "too_new",
  /** Updates an active hold keeps out of the other tabs */
  Held = "held",
}

/** What a row of the list updates. */
export enum UpdateRowKind {
  Package = "package",
  /** The packages of an update group, taken together */
  Group = "group",
}

/** Ecosystems the list covers, as API contracts spell them. */
export enum UpdateEcosystem {
  Npm = "npm",
  Packagist = "packagist",
}

/** Which of a package's two targets a row offers. */
export enum UpdateTargetKind {
  /** The newest eligible version in the resolved major */
  SameMajor = "same_major",
  /** The newest eligible version overall, in a later major */
  Latest = "latest",
}

/** How far a target is from the resolved version; 0.x minors count as majors. */
export enum VersionJump {
  Major = "major",
  Minor = "minor",
  Patch = "patch",
}

/** Whether a workspace takes an update in its lockfile alone or must edit its manifest. */
export enum UpdateChange {
  /** The target satisfies the declared constraint */
  Lockfile = "lockfile",
  Manifest = "manifest",
}

/** How closely to look at an update before taking it (see "Impact level" in GLOSSARY.md). */
export enum ImpactLevel {
  Low = "low",
  Review = "review",
  High = "high",
}

/** Why an update has its impact level; each reason sets one level. */
export enum ImpactReason {
  /** High: a prod dependency jumps a major */
  MajorJump = "major_jump",
  /** High: the target's licence differs from the resolved version's */
  LicenseChange = "license_change",
  /** High: the target declares npm install scripts the resolved version does not */
  InstallScripts = "install_scripts",
  /** High: a known vulnerability affects the target version */
  VulnerableTarget = "vulnerable_target",
  /** Review: a prod dependency jumps a minor */
  MinorJump = "minor_jump",
  /** Review: the target declares direct dependencies the resolved version does not */
  NewDependencies = "new_dependencies",
  /** Low: a prod dependency jumps a patch */
  PatchJump = "patch_jump",
  /** Low: only development dependencies declare it */
  DevOnly = "dev_only",
}

const MAX_UPDATES_LIMIT = 500;

export class AvailableUpdatesQuery {
  @IsOptional()
  @IsEnum(UpdatesTab)
  tab: UpdatesTab = UpdatesTab.Eligible;

  /** Only this project's updates */
  @IsOptional()
  @IsUUID()
  project_id?: string;

  /** How many rows, first ones first; all when absent */
  @IsOptional()
  @Transform(({ value }: { value: string }) => parseInt(value, 10), {
    toClassOnly: true,
  })
  @IsInt()
  @Min(1)
  @Max(MAX_UPDATES_LIMIT)
  limit?: number;
}

/** A compare view of a member's source changes, from its oldest resolved version to its target. */
export class SourceChanges implements SourceChangesLink {
  @ApiProperty()
  url!: string;

  @ApiProperty({ enum: SOURCE_HOSTS })
  host!: Host;

  /** Commits when the registry recorded both, else guessed tags */
  @ApiProperty({ enum: SourceChangesBasis })
  built_from!: SourceChangesBasis;
}

/** One package a row updates, with its versions across the row's projects. */
export class AvailableUpdateMember {
  @ApiProperty()
  package!: string;

  @ApiProperty({ enum: UpdateEcosystem })
  ecosystem!: UpdateEcosystem;

  /** The versions the row's projects resolve today, oldest first */
  @ApiProperty({ type: [String] })
  resolved_versions!: string[];

  @ApiProperty()
  target_version!: string;

  @ApiProperty()
  published_on!: Date;

  /** The largest jump from a resolved version to the target */
  @ApiProperty({ enum: VersionJump })
  jump!: VersionJump;

  /** The source repository's releases page on GitHub or GitLab, else the homepage */
  @ApiProperty({ nullable: true, type: String })
  changelog_url!: string | null;

  /** Null without a GitHub or GitLab source repository */
  @ApiProperty({ nullable: true, type: SourceChanges })
  source_changes!: SourceChanges | null;

  /** Diffs the oldest resolved and target packages as the registry serves them; null outside npm */
  @ApiProperty({ nullable: true, type: String })
  published_changes_command!: string | null;

  /** Direct dependencies the target declares that a resolved version does not, by name */
  @ApiProperty({ type: [String] })
  new_dependencies!: string[];
}

/** A manifest edit to make before running a command. */
export class UpdateManifestEdit {
  @ApiProperty()
  file!: string;

  /** The lines to merge into the file */
  @ApiProperty()
  text!: string;
}

/** How one workspace of a project takes the update. */
export class AvailableUpdateWorkspace {
  @ApiProperty()
  workspace!: string;

  /** The package the command updates; a group row has one entry per member */
  @ApiProperty()
  package!: string;

  @ApiProperty()
  resolved_version!: string;

  /** The declared constraint; null when the SBOM recorded none */
  @ApiProperty({ nullable: true, type: String })
  constraint!: string | null;

  @ApiProperty()
  dev!: boolean;

  @ApiProperty({ enum: UpdateChange })
  change!: UpdateChange;

  /** Null when the analysis names no package manager we have commands for */
  @ApiProperty({ nullable: true, type: String })
  command!: string | null;

  @ApiProperty({ nullable: true, type: UpdateManifestEdit })
  manifest_edit!: UpdateManifestEdit | null;
}

export class AvailableUpdateProject {
  @ApiProperty()
  project_id!: string;

  @ApiProperty()
  project_name!: string;

  /** The project's current analysis is older than the organization's freshness threshold */
  @ApiProperty()
  stale!: boolean;

  /** One per workspace declaring the package, by workspace */
  @ApiProperty({ type: [AvailableUpdateWorkspace] })
  workspaces!: AvailableUpdateWorkspace[];
}

/** A newer version that is still younger than the minimum release age. */
export class TooNewNote {
  @ApiProperty()
  version!: string;

  /** When it passes the minimum release age */
  @ApiProperty()
  eligible_on!: Date;
}

/** What a hold's bound is: after it, the held update comes back. */
export enum HoldBoundKind {
  /** The held version only: a later target comes back */
  Version = "version",
  /** Every target in the held version's major line, from the held version on */
  Major = "major",
  /** Every target from the held version on, until the date */
  Date = "date",
}

/** The target a group hold holds for one member of the group. */
export class HeldMemberVersion {
  @ApiProperty()
  package!: string;

  @ApiProperty({ enum: UpdateEcosystem })
  ecosystem!: UpdateEcosystem;

  @ApiProperty()
  version!: string;
}

/** An active hold, as a row of the Held tab shows it. */
export class UpdateHoldView {
  @ApiProperty()
  id!: string;

  /** Null when the hold applies to every project of the organization */
  @ApiProperty({ nullable: true, type: String })
  project_id!: string | null;

  @ApiProperty({ nullable: true, type: String })
  project_name!: string | null;

  /** Null for an update group hold */
  @ApiProperty({ nullable: true, type: String })
  package!: string | null;

  @ApiProperty({ nullable: true, enum: UpdateEcosystem })
  ecosystem!: UpdateEcosystem | null;

  /** Null for a package hold */
  @ApiProperty({ nullable: true, type: String })
  update_group_id!: string | null;

  @ApiProperty({ nullable: true, type: String })
  update_group_name!: string | null;

  /** The held target of a package hold; null for a group hold */
  @ApiProperty({ nullable: true, type: String })
  held_version!: string | null;

  /** The held target of each member of a group hold; null for a package hold */
  @ApiProperty({ nullable: true, type: [HeldMemberVersion] })
  held_versions!: HeldMemberVersion[] | null;

  @ApiProperty({ enum: HoldBoundKind })
  bound_kind!: HoldBoundKind;

  /** Set only for a date bound */
  @ApiProperty({ nullable: true, type: Date })
  bound_date!: Date | null;

  @ApiProperty()
  reason!: string;

  @ApiProperty({ nullable: true, type: String })
  external_url!: string | null;

  /** Null once the author's account is deleted */
  @ApiProperty({ nullable: true, type: String })
  created_by_name!: string | null;

  @ApiProperty()
  created_on!: Date;
}

/**
 * One update across the organization's projects: one package, target kind and target version,
 * or one update group and target kind with each member's target.
 */
export class AvailableUpdate {
  /** Stable across requests while the row's package and target stay the same */
  @ApiProperty()
  key!: string;

  @ApiProperty({ enum: UpdateRowKind })
  kind!: UpdateRowKind;

  /** The update group of a group row; null for a package row */
  @ApiProperty({ nullable: true, type: String })
  update_group_id!: string | null;

  @ApiProperty({ nullable: true, type: String })
  update_group_name!: string | null;

  @ApiProperty({ enum: UpdateTargetKind })
  target_kind!: UpdateTargetKind;

  @ApiProperty({ type: [AvailableUpdateMember] })
  members!: AvailableUpdateMember[];

  /** When the target passes the minimum release age */
  @ApiProperty()
  eligible_on!: Date;

  /** The highest level across the row's projects */
  @ApiProperty({ enum: ImpactLevel })
  impact!: ImpactLevel;

  /** The reasons that set the level, in enum order */
  @ApiProperty({ enum: ImpactReason, isArray: true })
  impact_reasons!: ImpactReason[];

  /** Vulnerabilities the row's projects resolve by taking the update */
  @ApiProperty()
  resolved_vulnerability_count!: number;

  /** The worst of them, the one Fix next links to; null when none */
  @ApiProperty({ nullable: true, type: String })
  resolved_vulnerability_id!: string | null;

  /** The newest version above the target that is still too new */
  @ApiProperty({ nullable: true, type: TooNewNote })
  too_new_note!: TooNewNote | null;

  /** Became eligible in the last 24 hours */
  @ApiProperty()
  is_new!: boolean;

  /** Projects declaring the row's packages that already resolve the target or later */
  @ApiProperty()
  done_count!: number;

  /** Projects declaring the row's packages, done or not */
  @ApiProperty()
  total_count!: number;

  /** Projects with the update; a monorepo counts once */
  @ApiProperty()
  project_count!: number;

  /** By project name */
  @ApiProperty({ type: [AvailableUpdateProject] })
  projects!: AvailableUpdateProject[];

  /** The hold keeping the row in the Held tab; null in the other tabs */
  @ApiProperty({ nullable: true, type: UpdateHoldView })
  hold!: UpdateHoldView | null;
}

export class AvailableUpdatesList {
  /** Newest eligibility date first */
  @ApiProperty({ type: [AvailableUpdate] })
  rows!: AvailableUpdate[];

  /** The oldest registry fetch among the packages read; null when none was fetched */
  @ApiProperty({ nullable: true, type: Date })
  versions_as_of!: Date | null;

  /** Rows the Too new tab lists for the same project filter */
  @ApiProperty()
  too_new_count!: number;

  /** The soonest date a Too new tab row becomes eligible; null when there is none */
  @ApiProperty({ nullable: true, type: Date })
  too_new_eligible_on!: Date | null;
}
