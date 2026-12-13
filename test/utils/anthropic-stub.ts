import { createServer, type Server } from "http";
import type { AddressInfo } from "net";

/** A local stand-in for Anthropic's model lookup (GET /v1/models/:id). */
export class AnthropicStub {
  /** The key the stub accepts and the models it knows; tests change them. */
  key = "sk-ant-api03-good-test-value";
  models = ["claude-opus-5-5", "claude-sonnet-5-5", "claude-experimental-9"];
  /** Keys seen, newest last. */
  seenKeys: string[] = [];
  private server?: Server;

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      const send = (status: number, body: unknown): void => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      const bearer = (req.headers["authorization"] ?? "").replace(
        /^Bearer /,
        "",
      );
      const key = String(req.headers["x-api-key"] ?? bearer);
      this.seenKeys.push(key);
      const match = /^\/v1\/models\/([^/?]+)$/.exec(req.url ?? "");
      if (!match) {
        send(404, { type: "error", error: { type: "not_found_error" } });
      } else if (key !== this.key) {
        send(401, {
          type: "error",
          error: { type: "authentication_error", message: "invalid x-api-key" },
        });
      } else if (!this.models.includes(decodeURIComponent(match[1]!))) {
        send(404, {
          type: "error",
          error: { type: "not_found_error", message: "model not found" },
        });
      } else {
        send(200, {
          type: "model",
          id: match[1],
          display_name: match[1],
          created_at: "2026-10-01T00:00:00Z",
        });
      }
    });
    await new Promise<void>((resolve) =>
      this.server!.listen(0, "127.0.0.1", resolve),
    );
  }

  /** Base URL on the loopback address, which tests allow. */
  get url(): string {
    return `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }
}
