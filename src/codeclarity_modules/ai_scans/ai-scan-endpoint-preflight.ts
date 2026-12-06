import { ImportTargetNotAllowed } from "src/types/error.types";
import {
  aiScanAllowedPrivateHosts,
  HostLookupFailed,
  pinnedFetch,
  resolveOutboundUrl,
} from "src/utils/outbound-url";

import {
  type AiScanEndpointPreflight,
  MIN_CONTEXT_LENGTH,
} from "./ai-scan-endpoint.types";

/** The endpoint values a preflight needs. */
export interface PreflightTarget {
  base_url: string;
  model: string;
  context_length?: number | null;
}

const PRIVATE_HOST_ERROR =
  "The base URL resolves to a private, loopback or link-local address; the operator must list its host in AI_SCAN_ALLOWED_PRIVATE_HOSTS.";

// One preflight call may not take longer than this.
const CALL_TIMEOUT_MS = 15_000;

class PreflightFailed extends Error {}

/**
 * Whether the base URL may be saved: refuses a host that resolves to an internal
 * address unless allowlisted. A host that does not resolve yet is accepted.
 */
export async function isAddressAllowed(baseUrl: string): Promise<boolean> {
  try {
    await resolveOutboundUrl(baseUrl, {
      allowedPrivateHosts: aiScanAllowedPrivateHosts(),
    });
    return true;
  } catch (err) {
    if (err instanceof HostLookupFailed) return true;
    if (err instanceof ImportTargetNotAllowed) return false;
    throw err;
  }
}

async function ollama<T>(
  target: PreflightTarget,
  path: string,
  body?: unknown,
): Promise<T> {
  const url = `${target.base_url.replace(/\/+$/, "")}${path}`;
  let res: Response;
  try {
    res = await pinnedFetch(url, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      allowedPrivateHosts: aiScanAllowedPrivateHosts(),
      timeoutMs: CALL_TIMEOUT_MS,
      maxBodyBytes: 4 * 1024 * 1024,
    });
  } catch (err) {
    if (err instanceof HostLookupFailed)
      throw new PreflightFailed("The base URL's host does not resolve.");
    if (err instanceof ImportTargetNotAllowed)
      throw new PreflightFailed(PRIVATE_HOST_ERROR);
    throw new PreflightFailed(`Ollama is unreachable (${path}).`);
  }
  if (!res.ok) {
    throw new PreflightFailed(`Ollama ${path} answered HTTP ${res.status}.`);
  }
  try {
    return (await res.json()) as T;
  } catch {
    throw new PreflightFailed(`Ollama ${path} sent an unreadable answer.`);
  }
}

function numCtxOf(parameters: string | undefined): number | null {
  const match = /^\s*num_ctx\s+(\d+)/m.exec(parameters ?? "");
  return match ? Number(match[1]) : null;
}

/**
 * The Ollama preflight: version, tag present, and a served context of at least
 * 131,072 tokens (and of the configured length). Never throws.
 */
export async function preflightOllama(
  target: PreflightTarget,
): Promise<AiScanEndpointPreflight> {
  const result: AiScanEndpointPreflight = {
    ok: false,
    error: null,
    version: null,
    context_length: null,
  };
  const needed = Math.max(target.context_length ?? 0, MIN_CONTEXT_LENGTH);
  try {
    const version = await ollama<{ version?: string }>(target, "/api/version");
    result.version = version.version ?? null;
    const tags = await ollama<{ models?: { name?: string }[] }>(
      target,
      "/api/tags",
    );
    const names = new Set((tags.models ?? []).map((m) => m.name));
    if (!names.has(target.model) && !names.has(`${target.model}:latest`)) {
      throw new PreflightFailed(`Ollama has no model ${target.model}.`);
    }
    const show = await ollama<{ parameters?: string }>(target, "/api/show", {
      model: target.model,
    });
    result.context_length = numCtxOf(show.parameters);
    if (result.context_length === null) {
      throw new PreflightFailed(
        `Model ${target.model} sets no num_ctx; scans need at least ${needed} tokens of context.`,
      );
    }
    if (result.context_length < needed) {
      throw new PreflightFailed(
        `Model ${target.model} serves ${result.context_length} tokens of context; scans need at least ${needed}.`,
      );
    }
    result.ok = true;
  } catch (err) {
    if (!(err instanceof PreflightFailed)) throw err;
    result.error = err.message;
  }
  return result;
}

/** The values an Anthropic preflight needs; the key is used and never kept. */
export interface AnthropicPreflightTarget {
  base_url: string;
  model: string;
  api_key: string;
}

/**
 * The Anthropic preflight: a model lookup with the key (GET /v1/models/:id). One REST call, so the
 * API takes no SDK dependency for it; the service's scans use the official Go SDK. Never throws.
 */
export async function preflightAnthropic(
  target: AnthropicPreflightTarget,
): Promise<AiScanEndpointPreflight> {
  const result: AiScanEndpointPreflight = {
    ok: false,
    error: null,
    version: null,
    context_length: null,
  };
  const url = `${target.base_url.replace(/\/+$/, "")}/v1/models/${encodeURIComponent(target.model)}`;
  let res: Response;
  try {
    res = await pinnedFetch(url, {
      method: "GET",
      headers: {
        "x-api-key": target.api_key,
        "anthropic-version": "2023-06-01",
      },
      allowedPrivateHosts: aiScanAllowedPrivateHosts(),
      timeoutMs: CALL_TIMEOUT_MS,
      maxBodyBytes: 1024 * 1024,
    });
  } catch (err) {
    if (err instanceof HostLookupFailed)
      result.error = "The base URL's host does not resolve.";
    else if (err instanceof ImportTargetNotAllowed)
      result.error = PRIVATE_HOST_ERROR;
    else result.error = "Anthropic is unreachable.";
    return result;
  }
  if (res.status === 401 || res.status === 403) {
    result.error = "Anthropic refused the API key.";
  } else if (res.status === 404) {
    result.error = `Anthropic has no model ${target.model}.`;
  } else if (!res.ok) {
    result.error = `Anthropic answered HTTP ${res.status}.`;
  } else {
    result.ok = true;
  }
  return result;
}
