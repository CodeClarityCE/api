import { AiScanEndpoint } from "../../src/codeclarity_modules/ai_scans/ai-scan-endpoint.entity";
import {
  AiScanEndpointKind,
  AiScanEndpointStatus,
} from "../../src/codeclarity_modules/ai_scans/ai-scan-endpoint.types";

import { testHelper } from "./integration-test-helper";

/** Saves a checked Ollama endpoint for the organization, so scans can start on it. */
export async function addAiScanEndpoint(
  organizationId: string,
  fields: Partial<AiScanEndpoint> = {},
): Promise<AiScanEndpoint> {
  return testHelper
    .getDataSource()
    .getRepository(AiScanEndpoint)
    .save({
      organization: { id: organizationId },
      name: "Lab Ollama",
      kind: AiScanEndpointKind.OLLAMA,
      model: "qwen4-35b-a3b-scan:128k",
      base_url: "http://ollama.test:11434",
      context_length: 131072,
      max_concurrent_scans: 1,
      status: AiScanEndpointStatus.OK,
      created_on: new Date(),
      ...fields,
    });
}
