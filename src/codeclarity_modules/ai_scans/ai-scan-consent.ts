import { ApiProperty } from "@nestjs/swagger";
import { createHash } from "crypto";

/**
 * Version of the consent text. Bump it only for a material change (a new kind of data sent, a
 * new recipient): hosted endpoints then need renewed consent before their next scan starts.
 */
export const CONSENT_TEXT_VERSION = 1;

/** The provider's terms, linked rather than paraphrased. */
const ANTHROPIC_TERMS_URL = "https://www.anthropic.com/legal/commercial-terms";

const CHECKBOX =
  "I am authorized to send this organization's source code to Anthropic under our agreement with them.";

// {model}, {base_url} and {retention_days} are filled in when the text is shown.
const SECTIONS: readonly { heading: string; body: string }[] = [
  {
    heading: "Who receives the code",
    body: "Anthropic, through the model {model} at {base_url}.",
  },
  {
    heading: "What is sent",
    body: "Source files and their paths from the scanned commit, as many as the model chooses to read, which may include secrets committed in the code; CodeClarity's prompts; and any guidance users type at checkpoints.",
  },
  {
    heading: "How much",
    body: "Potentially the whole repository, over many requests, during each scan.",
  },
  {
    heading: "What the provider keeps",
    body: "Prompts are cached at the provider for up to 1 hour. Beyond that, the provider's terms apply.",
  },
  {
    heading: "What CodeClarity keeps",
    body: "A copy of every exchange in the scan record for {retention_days} days, which ADMINs of this organization can download.",
  },
  {
    heading: "Withdrawing",
    body: "You can withdraw consent on the endpoint at any time. That stops future sending but cannot recall code already sent, which stays under the provider's terms.",
  },
];

/** SHA-256 of the consent template, stored with each consent. */
export const CONSENT_TEXT_HASH = createHash("sha256")
  .update(JSON.stringify({ sections: SECTIONS, checkbox: CHECKBOX }))
  .digest("hex");

/** Days scan records are kept: AI_SCAN_RECORD_RETENTION_DAYS, default 90, as the service reads it. */
function retentionDays(): number {
  const n = Number(process.env["AI_SCAN_RECORD_RETENTION_DAYS"] ?? "");
  return Number.isInteger(n) && n >= 1 ? n : 90;
}

export class AiScanConsentSection {
  @ApiProperty()
  heading!: string;

  @ApiProperty()
  body!: string;
}

/** The consent screen's text for one endpoint's values. */
export class AiScanConsentText {
  @ApiProperty({ description: "Send it back with the consent." })
  version!: number;

  @ApiProperty()
  hash!: string;

  @ApiProperty({ type: [AiScanConsentSection] })
  sections!: AiScanConsentSection[];

  @ApiProperty()
  checkbox!: string;

  @ApiProperty()
  terms_url!: string;
}

/** The consent text filled in for the model and base URL the code would go to. */
export function consentText(model: string, baseUrl: string): AiScanConsentText {
  const fill = (s: string): string =>
    s
      .replaceAll("{model}", model)
      .replaceAll("{base_url}", baseUrl)
      .replaceAll("{retention_days}", String(retentionDays()));
  return {
    version: CONSENT_TEXT_VERSION,
    hash: CONSENT_TEXT_HASH,
    sections: SECTIONS.map((s) => ({ heading: s.heading, body: fill(s.body) })),
    checkbox: CHECKBOX,
    terms_url: ANTHROPIC_TERMS_URL,
  };
}
