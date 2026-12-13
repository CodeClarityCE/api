/** Tells the AI scan service to run a scan's step; the scan row says what the step is. */
export interface AiScanStepMessage {
  scanId: string;
  seq: number;
}

// The service's step queue, declared with the same arguments as service-ai-scan and the
// deployment's rabbitmq-definitions.json. RabbitMQ 4.3 has consumer timeouts on quorum queues only.
export const AI_SCAN_STEPS_QUEUE = "ai_scan_steps";
export const AI_SCAN_STEPS_QUEUE_ARGS = {
  "x-queue-type": "quorum",
  "x-consumer-timeout": 7_200_000,
};

/**
 * Hands an AI scan step message to the service.
 * @throws When the broker did not accept the message
 */
export abstract class AiScanStepPublisher {
  abstract publish(message: AiScanStepMessage): Promise<void>;
}

/** Keeps published messages in memory, for tests. */
export class InMemoryAiScanStepPublisher extends AiScanStepPublisher {
  readonly published: AiScanStepMessage[] = [];

  publish(message: AiScanStepMessage): Promise<void> {
    this.published.push(message);
    return Promise.resolve();
  }
}
