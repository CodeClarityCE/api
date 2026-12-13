import { type ConfigService } from "@nestjs/config";
import * as amqp from "amqplib";
import { EventEmitter } from "events";

import { RabbitMqAiScanStepPublisher } from "./rabbitmq-ai-scan-step-publisher";

jest.mock("amqplib", () => ({ connect: jest.fn() }));

const config = {
  getOrThrow: (key: string): string =>
    ({
      AMQP_PROTOCOL: "amqp",
      AMQP_USER: "guest",
      AMQP_HOST: "rabbitmq",
      AMQP_PORT: "5672",
    })[key]!,
} as unknown as ConfigService;

describe("RabbitMqAiScanStepPublisher", () => {
  it("sends a persistent step message to the queue as the service declares it", async () => {
    const channel = Object.assign(new EventEmitter(), {
      assertQueue: jest.fn().mockResolvedValue({}),
      sendToQueue: jest.fn(
        (_q: string, _c: Buffer, _o: unknown, cb: (err: unknown) => void) => {
          cb(null);
          return true;
        },
      ),
    });
    const connection = Object.assign(new EventEmitter(), {
      createConfirmChannel: jest.fn().mockResolvedValue(channel),
      close: jest.fn().mockResolvedValue(undefined),
    });
    (amqp.connect as unknown as jest.Mock).mockResolvedValue(connection);
    const publisher = new RabbitMqAiScanStepPublisher(config);

    await publisher.publish({ scanId: "scan-1", seq: 6 });
    await publisher.onApplicationShutdown();

    // Same as service-ai-scan and rabbitmq-definitions.json: a durable quorum queue with a 2 h
    // consumer timeout, which RabbitMQ 4.3 refuses on a classic queue.
    expect(channel.assertQueue).toHaveBeenCalledWith("ai_scan_steps", {
      durable: true,
      arguments: {
        "x-queue-type": "quorum",
        "x-consumer-timeout": 2 * 60 * 60 * 1000,
      },
    });
    const [queue, body, options] = channel.sendToQueue.mock.calls[0]!;
    expect(queue).toBe("ai_scan_steps");
    expect(JSON.parse(body.toString())).toEqual({ scanId: "scan-1", seq: 6 });
    expect(options).toMatchObject({ persistent: true });
  });
});
