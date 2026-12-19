import { ownValue } from "src/utils/own-value";
const PURL_TYPES: Record<string, string> = {
  npm: "npm",
  packagist: "composer",
  pypi: "pypi",
  cargo: "cargo",
};

/** The package URL of a dependency of an SBOM ecosystem, e.g. pkg:npm/%40vue/shared@3.5.0 */
export function packageUrl(
  name: string,
  version: string,
  ecosystem: string | undefined,
): string {
  const type = ownValue(PURL_TYPES, ecosystem ?? "npm") ?? "generic";
  const path = (type === "pypi" ? name.toLowerCase().replace(/_/g, "-") : name)
    .split("/")
    .map(encodeURIComponent)
    .join("/");
  return `pkg:${type}/${path}@${encodeURIComponent(version)}`;
}

// SBOM ecosystems by the OSV ecosystem names vulnerability instances carry.
const SBOM_ECOSYSTEMS: Record<string, string> = {
  npm: "npm",
  Packagist: "packagist",
  PyPI: "pypi",
  "crates.io": "cargo",
};

/** The SBOM ecosystem of an OSV ecosystem name such as "Packagist"; undefined when unknown. */
export function sbomEcosystemOf(
  osvEcosystem: string | null | undefined,
): string | undefined {
  return osvEcosystem ? ownValue(SBOM_ECOSYSTEMS, osvEcosystem) : undefined;
}
