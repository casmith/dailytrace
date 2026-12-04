import {
  AddIncrementSchema,
  BatchEventsSchema,
  EventSchema,
  MAX_BATCH_SIZE,
} from './dto';

const base = {
  metricKey: 'tasks.completed',
  occurredAt: '2026-12-01T15:00:00Z',
};

describe('EventSchema', () => {
  it('accepts a negative MetricIncremented (decrement)', () => {
    const r = EventSchema.safeParse({
      ...base,
      type: 'MetricIncremented',
      payload: { value: -1, unit: 'task' },
    });
    expect(r.success).toBe(true);
  });

  it('rejects a zero MetricIncremented', () => {
    const r = EventSchema.safeParse({
      ...base,
      type: 'MetricIncremented',
      payload: { value: 0 },
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(['payload', 'value']);
  });

  it('accepts zero and positive MetricRecorded', () => {
    for (const value of [0, 3]) {
      const r = EventSchema.safeParse({
        ...base,
        type: 'MetricRecorded',
        payload: { value },
      });
      expect(r.success).toBe(true);
    }
  });

  it('rejects a negative MetricRecorded', () => {
    const r = EventSchema.safeParse({
      ...base,
      type: 'MetricRecorded',
      payload: { value: -1 },
    });
    expect(r.success).toBe(false);
  });

  it('defaults the unit', () => {
    const r = EventSchema.parse({
      ...base,
      type: 'MetricIncremented',
      payload: { value: 1 },
    });
    expect(r.payload.unit).toBe('drink');
  });
});

describe('AddIncrementSchema', () => {
  const cmd = { metricKey: 'tasks.completed', date: '2026-12-01' };

  it('accepts positive and negative amounts', () => {
    expect(AddIncrementSchema.safeParse({ ...cmd, amount: 1 }).success).toBe(
      true,
    );
    expect(AddIncrementSchema.safeParse({ ...cmd, amount: -1 }).success).toBe(
      true,
    );
  });

  it('rejects a zero amount', () => {
    expect(AddIncrementSchema.safeParse({ ...cmd, amount: 0 }).success).toBe(
      false,
    );
  });
});

describe('BatchEventsSchema', () => {
  const item = {
    ...base,
    type: 'MetricIncremented',
    payload: { value: 1 },
  };

  it('accepts per-item idempotency keys', () => {
    const r = BatchEventsSchema.parse({
      events: [
        { ...item, idempotencyKey: '6f1c2c1e-3a4b-5c6d-8e9f-0a1b2c3d4e5f' },
        item,
      ],
    });
    expect(r.events[0].idempotencyKey).toBeDefined();
    expect(r.events[1].idempotencyKey).toBeUndefined();
  });

  it('applies the same value rules as /events', () => {
    const r = BatchEventsSchema.safeParse({
      events: [item, { ...item, payload: { value: 0 } }],
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].path).toEqual(['events', 1, 'payload', 'value']);
  });

  it('rejects a non-uuid idempotency key', () => {
    const r = BatchEventsSchema.safeParse({
      events: [{ ...item, idempotencyKey: 'nope' }],
    });
    expect(r.success).toBe(false);
  });

  it('rejects empty and oversized batches', () => {
    expect(BatchEventsSchema.safeParse({ events: [] }).success).toBe(false);
    expect(
      BatchEventsSchema.safeParse({
        events: Array.from({ length: MAX_BATCH_SIZE + 1 }, () => item),
      }).success,
    ).toBe(false);
    expect(
      BatchEventsSchema.safeParse({
        events: Array.from({ length: MAX_BATCH_SIZE }, () => item),
      }).success,
    ).toBe(true);
  });
});
