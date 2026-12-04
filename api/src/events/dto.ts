import { z } from 'zod';

// All event types your system knows
export const EventTypeSchema = z.enum(['MetricRecorded', 'MetricIncremented']);
export type EventType = z.infer<typeof EventTypeSchema>;

// Generic event shape
const EventObjectSchema = z.object({
  eventId: z.string().uuid().optional(),
  metricKey: z.string().min(1),
  type: EventTypeSchema, // allow both
  actor: z.string().optional(),
  occurredAt: z.string().datetime(),
  recordedAt: z.string().datetime().optional(),
  payload: z.object({
    value: z.number(),
    unit: z.string().default('drink'),
  }),
});

// MetricRecorded is an absolute snapshot, so it must be >= 0.
// MetricIncremented is a signed delta (e.g. -1 when a completed task is
// reopened), so it may be negative but not 0: a zero delta is a no-op and
// almost certainly a client bug.
function checkValueSign(
  e: z.infer<typeof EventObjectSchema>,
  ctx: z.RefinementCtx,
) {
  if (e.type === 'MetricRecorded' && e.payload.value < 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['payload', 'value'],
      message: 'MetricRecorded value must be nonnegative',
    });
  }
  if (e.type === 'MetricIncremented' && e.payload.value === 0) {
    ctx.addIssue({
      code: 'custom',
      path: ['payload', 'value'],
      message: 'MetricIncremented value must be nonzero',
    });
  }
}

export const EventSchema = EventObjectSchema.superRefine(checkValueSign);
export type EventInput = z.infer<typeof EventSchema>;

// Batch ingest (backfills). The Idempotency-Key header is per request, so each
// item may carry its own idempotencyKey instead.
export const MAX_BATCH_SIZE = 1000;
export const BatchEventItemSchema = EventObjectSchema.extend({
  idempotencyKey: z.string().uuid().optional(),
}).superRefine(checkValueSign);
export const BatchEventsSchema = z.object({
  events: z.array(BatchEventItemSchema).min(1).max(MAX_BATCH_SIZE),
});
export type BatchEventsInput = z.infer<typeof BatchEventsSchema>;

// Command for setting total
export const RecordDailySchema = z.object({
  metricKey: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  value: z.number().nonnegative(),
  unit: z.string().default('drink'),
});
export type RecordDailyInput = z.infer<typeof RecordDailySchema>;

// Command for incrementing; a negative amount is a decrement
export const AddIncrementSchema = z.object({
  metricKey: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amount: z.number().refine((n) => n !== 0, 'amount must be nonzero'),
  unit: z.string().default('drink'),
});
export type AddIncrementInput = z.infer<typeof AddIncrementSchema>;
