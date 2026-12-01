import { UpdateEcosystem } from "./updates.types";

const LANGUAGE_OF: Record<UpdateEcosystem, string> = {
  [UpdateEcosystem.Npm]: "javascript",
  [UpdateEcosystem.Packagist]: "php",
};

/** The knowledge `package.language` of an ecosystem. */
export const languageOf = (ecosystem: UpdateEcosystem): string =>
  LANGUAGE_OF[ecosystem];

/** The ecosystem of a knowledge `package.language`; anything but PHP is npm. */
export const ecosystemOfLanguage = (language: string): UpdateEcosystem =>
  language === LANGUAGE_OF[UpdateEcosystem.Packagist]
    ? UpdateEcosystem.Packagist
    : UpdateEcosystem.Npm;

/** True for what Composer lists beside packages, such as "php" and "ext-json": its names have no vendor. */
export const isPlatformRequirement = (
  ecosystem: UpdateEcosystem,
  name: string,
): boolean => ecosystem === UpdateEcosystem.Packagist && !name.includes("/");
