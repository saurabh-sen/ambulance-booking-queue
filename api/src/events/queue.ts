import { randomUUID } from 'node:crypto';

/**
 * A minimal queue contract shaped after Amazon SQS (SendMessage /
 * ReceiveMessage / DeleteMessage) so the in-memory implementation can be
 * swapped for an SQS client without touching producers or consumers.
 *
 * Semantics (same as SQS standard queues): at-least-once delivery. A received
 * message is hidden for `visibilityTimeoutMs`; if it is not deleted in that
 * window it becomes visible again and is redelivered.
 */
export interface ReceivedMessage<T> {
  messageId: string;
  receiptHandle: string;
  body: T;
  receiveCount: number;
}

export interface MessageQueue<T> {
  send(body: T): Promise<void>;
  receive(opts?: { maxMessages?: number; waitTimeMs?: number }): Promise<ReceivedMessage<T>[]>;
  delete(receiptHandle: string): Promise<void>;
}

interface Stored<T> {
  messageId: string;
  body: T;
  visibleAt: number;
  receiveCount: number;
  receiptHandle: string | null;
}

export interface InMemoryQueueOptions {
  visibilityTimeoutMs?: number;
  /** After this many receives without a delete, move to the dead-letter list. */
  maxReceiveCount?: number;
  now?: () => number;
}

export class InMemoryQueue<T> implements MessageQueue<T> {
  private readonly messages: Stored<T>[] = [];
  readonly deadLetters: T[] = [];
  private waiters: Array<() => void> = [];
  private readonly visibilityTimeoutMs: number;
  private readonly maxReceiveCount: number;
  private readonly now: () => number;

  constructor(opts: InMemoryQueueOptions = {}) {
    this.visibilityTimeoutMs = opts.visibilityTimeoutMs ?? 30_000;
    this.maxReceiveCount = opts.maxReceiveCount ?? 5;
    this.now = opts.now ?? Date.now;
  }

  async send(body: T): Promise<void> {
    // Clone so producers can't mutate a queued message (as with a real broker).
    this.messages.push({
      messageId: randomUUID(),
      body: structuredClone(body),
      visibleAt: 0,
      receiveCount: 0,
      receiptHandle: null,
    });
    const waiters = this.waiters;
    this.waiters = [];
    waiters.forEach((wake) => wake());
  }

  async receive(opts: { maxMessages?: number; waitTimeMs?: number } = {}): Promise<ReceivedMessage<T>[]> {
    const max = opts.maxMessages ?? 10;
    const waitTimeMs = opts.waitTimeMs ?? 0;
    let batch = this.take(max);
    if (batch.length === 0 && waitTimeMs > 0) {
      // Long polling: wait for a send or the timeout, whichever comes first.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, waitTimeMs);
        function done() {
          clearTimeout(timer);
          resolve();
        }
        this.waiters.push(done);
      });
      batch = this.take(max);
    }
    return batch;
  }

  async delete(receiptHandle: string): Promise<void> {
    const i = this.messages.findIndex((m) => m.receiptHandle === receiptHandle);
    if (i !== -1) this.messages.splice(i, 1);
  }

  /** Number of messages still in the queue (visible or in flight). */
  get size(): number {
    return this.messages.length;
  }

  private take(max: number): ReceivedMessage<T>[] {
    const now = this.now();
    const out: ReceivedMessage<T>[] = [];
    for (let i = 0; i < this.messages.length && out.length < max; ) {
      const m = this.messages[i]!;
      if (m.visibleAt > now) {
        i++;
        continue;
      }
      if (m.receiveCount >= this.maxReceiveCount) {
        this.deadLetters.push(m.body);
        this.messages.splice(i, 1);
        continue;
      }
      m.receiveCount++;
      m.visibleAt = now + this.visibilityTimeoutMs;
      m.receiptHandle = randomUUID();
      out.push({
        messageId: m.messageId,
        receiptHandle: m.receiptHandle,
        body: structuredClone(m.body),
        receiveCount: m.receiveCount,
      });
      i++;
    }
    return out;
  }
}
