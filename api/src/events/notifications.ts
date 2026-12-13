import type { MessageQueue } from './queue.js';
import type { BookingEvent } from './types.js';

export interface SmsSender {
  send(to: string, text: string): Promise<void>;
}

export interface Logger {
  info(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

/** "Sends" an SMS by logging it. Swap for a real SMS provider later. */
export class LoggingSmsSender implements SmsSender {
  readonly sent: Array<{ to: string; text: string }> = [];
  constructor(private readonly log: Logger) {}
  async send(to: string, text: string): Promise<void> {
    this.sent.push({ to, text });
    this.log.info({ sms: { to, text } }, `SMS to ${to}: ${text}`);
  }
}

export function smsText(event: BookingEvent): string {
  switch (event.type) {
    case 'booking.assigned': {
      const eta = event.etaMinutes !== null ? ` ETA about ${event.etaMinutes} min.` : '';
      return (
        `RED.Health: Hi ${event.patientName}, ambulance ${event.ambulance.vehicleNumber} ` +
        `(${event.ambulance.type}) has been assigned to booking #${event.bookingId}.${eta}`
      );
    }
    case 'booking.completed':
      return (
        `RED.Health: Booking #${event.bookingId} is complete. ${event.patientName} has reached ` +
        `${event.destinationHospital}. Wishing a speedy recovery.`
      );
  }
}

/**
 * Long-polls the queue and sends an SMS per event. A message is deleted only
 * after the SMS succeeds, so failures are retried via the visibility timeout.
 * Duplicate event ids are skipped to soften at-least-once delivery.
 */
export class NotificationConsumer {
  private running = false;
  private loop: Promise<void> | null = null;
  private readonly seen = new Set<string>();

  constructor(
    private readonly queue: MessageQueue<BookingEvent>,
    private readonly sms: SmsSender,
    private readonly log: Logger,
    private readonly waitTimeMs = 1000,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.running = false;
    await this.loop;
  }

  /** Processes whatever is currently available once. Useful in tests. */
  async pollOnce(waitTimeMs = 0): Promise<number> {
    const messages = await this.queue.receive({ maxMessages: 10, waitTimeMs });
    for (const m of messages) {
      try {
        if (!this.seen.has(m.body.eventId)) {
          await this.sms.send(m.body.phone, smsText(m.body));
          this.seen.add(m.body.eventId);
        }
        await this.queue.delete(m.receiptHandle);
      } catch (err) {
        this.log.error({ err, messageId: m.messageId }, 'notification failed; will retry');
      }
    }
    return messages.length;
  }

  private async run(): Promise<void> {
    while (this.running) {
      try {
        await this.pollOnce(this.waitTimeMs);
      } catch (err) {
        this.log.error({ err }, 'notification consumer poll failed');
      }
    }
  }
}
