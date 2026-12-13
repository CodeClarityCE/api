import { Injectable } from "@nestjs/common";
import { Readable } from "stream";
import type { ReadableStream } from "stream/web";

import { loadSecretsCipher } from "src/base_modules/secrets/secrets-cipher";
import { CodeClarityLogger } from "src/services/logger.service";
import { EntityNotFound } from "src/types/error.types";

import { recordDownloadToken } from "./ai-scan-record-token";
import {
  AiScanRecordDeleted,
  AiScanRecordsUnavailable,
} from "./ai-scans.errors";

// How long the token sent to the service stays valid; the service refuses longer ones.
const TOKEN_LIFE_MS = 60 * 1000;

/** Opens a scan's record archive from the AI scan service, which owns the records volume. */
@Injectable()
export class AiScanRecordFetcher {
  private readonly logger = CodeClarityLogger.forService("AiScanRecords");

  async open(orgId: string, scanId: string): Promise<Readable> {
    const base = process.env["AI_SCAN_RECORDS_URL"];
    if (base === undefined || base === "") throw new AiScanRecordsUnavailable();
    let response: Response;
    try {
      const token = recordDownloadToken(
        loadSecretsCipher(),
        orgId,
        scanId,
        new Date(Date.now() + TOKEN_LIFE_MS),
      );
      response = await fetch(
        `${base.replace(/\/$/, "")}/records/${encodeURIComponent(orgId)}/${encodeURIComponent(scanId)}`,
        { headers: { authorization: `Bearer ${token}` } },
      );
    } catch (error) {
      this.logger.warn("Could not reach the AI scan record server", {
        aiScanId: scanId,
        organizationId: orgId,
        error: error instanceof Error ? error.name : "unknown",
      });
      throw new AiScanRecordsUnavailable(error);
    }
    if (response.ok && response.body !== null) {
      return Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
    }
    await response.body?.cancel();
    if (response.status === 404) throw new EntityNotFound();
    if (response.status === 410) throw new AiScanRecordDeleted();
    this.logger.warn("The AI scan record server refused a download", {
      aiScanId: scanId,
      organizationId: orgId,
      status: response.status,
    });
    throw new AiScanRecordsUnavailable();
  }
}
