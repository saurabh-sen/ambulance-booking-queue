import { describe, expect, it, vi } from 'vitest';
import { LoggingSmsSender, NotificationConsumer, smsText, type SmsSender } from '../../src/events/notifications.js';
import { InMemoryQueue } from '../../src/events/queue.js';
import type { BookingEvent } from '../../src/events/types.js';

const log = { info: vi.fn(), error: vi.fn() };

const assigned: BookingEvent = {
  type: 'booking.assigned',
  eventId: 'e1',
  occurredAt: '2026-01-01T00:00:00Z',
  bookingId: 42,
  patientName: 'Test Patient',
  phone: '9000000001',
  priority: 'critical',
  ambulance: { vehicleNumber: 'TS09-RD-0101', type: 'ALS' },
  etaMinutes: 7,
};

describe('InMemoryQueue', () => {
  it('delivers, hides in-flight messages, and removes on delete', async () => {
    const q = new InMemoryQueue<string>();
    await q.send('a');
    const [m] = await q.receive();
    expect(m?.body).toBe('a');
    expect(await q.receive()).toEqual([]); // invisible while in flight
    await q.delete(m!.receiptHandle);
    expect(q.size).toBe(0);
  });

  it('redelivers after the visibility timeout if not deleted', async () => {
    let now = 0;
    const q = new InMemoryQueue<string>({ visibilityTimeoutMs: 100, now: () => now });
    await q.send('a');
    await q.receive();
    now = 101;
    const [again] = await q.receive();
    expect(again?.body).toBe('a');
    expect(again?.receiveCount).toBe(2);
  });

  it('dead-letters after maxReceiveCount', async () => {
    let now = 0;
    const q = new InMemoryQueue<string>({ visibilityTimeoutMs: 1, maxReceiveCount: 2, now: () => now });
    await q.send('poison');
    await q.receive();
    now = 10;
    await q.receive();
    now = 20;
    expect(await q.receive()).toEqual([]);
    expect(q.deadLetters).toEqual(['poison']);
  });

  it('long-poll wakes up when a message arrives', async () => {
    const q = new InMemoryQueue<string>();
    const pending = q.receive({ waitTimeMs: 5000 });
    await q.send('late');
    expect((await pending).map((m) => m.body)).toEqual(['late']);
  });
});

describe('NotificationConsumer', () => {
  it('sends an SMS per event and deletes the message', async () => {
    const q = new InMemoryQueue<BookingEvent>();
    const sms = new LoggingSmsSender(log);
    const consumer = new NotificationConsumer(q, sms, log);
    await q.send(assigned);
    await consumer.pollOnce();
    expect(sms.sent).toEqual([{ to: '9000000001', text: smsText(assigned) }]);
    expect(q.size).toBe(0);
  });

  it('leaves the message for retry when sending fails', async () => {
    let now = 0;
    const q = new InMemoryQueue<BookingEvent>({ visibilityTimeoutMs: 10, now: () => now });
    const flaky: SmsSender = { send: vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(undefined) };
    const consumer = new NotificationConsumer(q, flaky, log);
    await q.send(assigned);
    await consumer.pollOnce();
    expect(q.size).toBe(1);
    now = 20;
    await consumer.pollOnce();
    expect(flaky.send).toHaveBeenCalledTimes(2);
    expect(q.size).toBe(0);
  });

  it('runs as a background loop', async () => {
    const q = new InMemoryQueue<BookingEvent>();
    const sms = new LoggingSmsSender(log);
    const consumer = new NotificationConsumer(q, sms, log, 50);
    consumer.start();
    await q.send(assigned);
    await vi.waitFor(() => expect(sms.sent).toHaveLength(1));
    await consumer.stop();
  });

  it('formats SMS text with vehicle and ETA', () => {
    expect(smsText(assigned)).toContain('TS09-RD-0101 (ALS)');
    expect(smsText(assigned)).toContain('ETA about 7 min');
  });
});
