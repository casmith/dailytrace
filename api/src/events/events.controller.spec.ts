import { BadRequestException } from '@nestjs/common';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

describe('EventsController', () => {
  const svc = {
    insertEvent: jest.fn().mockResolvedValue({ ok: true }),
    insertBatch: jest.fn().mockResolvedValue({ ok: true }),
  };
  const ctrl = new EventsController(svc as unknown as EventsService);
  const event = {
    metricKey: 'tasks.completed',
    type: 'MetricIncremented',
    occurredAt: '2026-12-01T15:00:00Z',
    payload: { value: -1, unit: 'task' },
  };

  beforeEach(() => jest.clearAllMocks());

  it('passes the idempotency-key header through', async () => {
    await ctrl.postEvent(event, 'aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa');
    expect(svc.insertEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa',
      }),
    );
  });

  it('answers 400 for an invalid event', async () => {
    await expect(
      ctrl.postEvent({ ...event, payload: { value: 0 } }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(svc.insertEvent).not.toHaveBeenCalled();
  });

  it('answers 400 for an invalid batch item, naming its index', async () => {
    const err: unknown = await ctrl
      .postEventBatch({
        events: [event, { ...event, type: 'MetricRecorded' }],
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect((err as BadRequestException).message).toContain('events[1]');
    expect(svc.insertBatch).not.toHaveBeenCalled();
  });

  it('passes a valid batch to the service', async () => {
    await ctrl.postEventBatch({ events: [event, event] });
    expect(svc.insertBatch).toHaveBeenCalledWith([
      expect.objectContaining({ metricKey: 'tasks.completed' }),
      expect.objectContaining({ metricKey: 'tasks.completed' }),
    ]);
  });
});
