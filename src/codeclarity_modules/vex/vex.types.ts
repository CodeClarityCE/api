import type {
  ExceptionJustification,
  ExceptionKind,
} from "src/codeclarity_modules/exceptions/exception.types";

// The frontend copies VexFormat in frontend/src/codeclarity_components/vex/vex.ts.
// The umbrella type-sync check (scripts/type-sync) fails CI when it lacks a value.
// The CLI's backend/cmd/vex.go copies the values in vexFormats, outside that check.

/** The VEX document formats the API writes. */
export enum VexFormat {
  OpenVex = "openvex",
  CycloneDx = "cyclonedx",
}

/** The exception a statement states. */
interface VexStatementException {
  kind: ExceptionKind;
  justification: ExceptionJustification | null;
  statement: string;
  expires_on: Date | null;
}

/** One change that resolves the statement's instances. */
export interface VexStatementRemediation {
  package: string;
  target_version: string;
  /** Null without a package manager we have commands for */
  command: string | null;
}

/** What a VEX document states about one vulnerability, package and installed version, in any format. */
export interface VexStatement {
  vulnerability_id: string;
  /** Its other ids, sorted */
  aliases: string[];
  package: string;
  installed_version: string;
  /** The package URL at the installed version, as the SBOM names it */
  purl: string;
  /** The exception's last update, or the analysis time when not excepted */
  timestamp: Date;
  /** Null when no exception applies */
  exception: VexStatementException | null;
  /** Remediations of its unexcepted instances; empty when none is known */
  remediations: VexStatementRemediation[];
}

/** One analysis of a project, as VEX documents state it. */
export interface VexSubject {
  /** The organization's name */
  author: string;
  /** The project's IRI: its repository at the analysed commit or ref, or a CodeClarity urn for uploads */
  product: string;
  project_name: string;
  analysis_id: string;
  /** Sorted by vulnerability id, package, version and purl */
  statements: VexStatement[];
}
