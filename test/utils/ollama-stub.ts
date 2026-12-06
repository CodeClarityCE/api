import { createServer, type Server } from "http";
import type { AddressInfo } from "net";

/** What the stub Ollama serves; tests change it between calls. */
export interface OllamaStubState {
  version: string;
  tags: string[];
  numCtx: number;
}

/** A local stand-in for Ollama's /api/version, /api/tags and /api/show. */
export class OllamaStub {
  state: OllamaStubState = {
    version: "0.13.1",
    tags: ["qwen4-35b-a3b-scan:128k"],
    numCtx: 131072,
  };
  private server?: Server;

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      const send = (status: number, body: unknown): void => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.url === "/api/version") {
        send(200, { version: this.state.version });
      } else if (req.url === "/api/tags") {
        send(200, { models: this.state.tags.map((name) => ({ name })) });
      } else if (req.url === "/api/show" && req.method === "POST") {
        let raw = "";
        req.on("data", (chunk: Buffer) => (raw += chunk.toString()));
        req.on("end", () => {
          const { model } = JSON.parse(raw) as { model: string };
          if (!this.state.tags.includes(model)) {
            send(404, { error: `model '${model}' not found` });
            return;
          }
          send(200, {
            parameters: `temperature 1\nnum_ctx ${this.state.numCtx}\n`,
          });
        });
      } else {
        send(404, { error: "not found" });
      }
    });
    await new Promise<void>((resolve) =>
      this.server!.listen(0, "127.0.0.1", resolve),
    );
  }

  get port(): number {
    return (this.server!.address() as AddressInfo).port;
  }

  /** Base URL on the loopback address, which tests allow. */
  get url(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }
}
