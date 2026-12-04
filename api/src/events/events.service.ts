import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { EventType } from './dto';
import { Pool, PoolClient } from 'pg';
import { randomUUID } from 'crypto';

export type NewEvent = {
  eventId?: string;
  metricKey: string;
  type: EventType;
  actor?: string;
  occurredAt: string; // ISO
  recordedAt?: string; // ISO
  payload: { value: number; unit: string };
  idempotencyKey?: string; // from header or batch item (uuid recommended)
};

export type InsertResult = { eventId: string; idempotent: boolean };

// A unique violation inside a transaction means a concurrent request won a
// race (same idempotency key or same eventId). We roll back and run the whole
// transaction again, which then resolves the duplicate via the lookups.
const MAX_TX_ATTEMPTS = 3;

// Rollups are bucketed in America/Chicago; refresh windows are aligned to them.
const ROLLUPS: [view: string, width: string][] = [
  ['ca_daily', '1 day'],
  ['ca_monthly', '1 month'],
  ['ca_quarterly', '3 months'],
  ['ca_yearly', '1 year'],
];

function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: string } | null)?.code === '23505';
}

@Injectable()
export class EventsService {
  private readonly logger = new Logger(EventsService.name);

  constructor(@Inject('PG_POOL') private pool: Pool) {}

  async insertEvent(input: NewEvent) {
    const r = await this.inTransaction((client) =>
      this.insertOne(client, input),
    );
    return r.idempotent
      ? { ok: true, eventId: r.eventId, idempotent: true }
      : { ok: true, eventId: r.eventId };
  }

  /**
   * Insert many events atomically (all or nothing). Items already present
   * (same idempotency key, or same eventId with identical content) are
   * skipped and reported as idempotent, so re-running a backfill is safe.
   * A conflicting item (same eventId, different content) fails the batch.
   */
  async insertBatch(items: NewEvent[]) {
    const results = await this.inTransaction(async (client) => {
      const out: (InsertResult & { index: number })[] = [];
      for (const [index, item] of items.entries()) {
        try {
          out.push({ index, ...(await this.insertOne(client, item)) });
        } catch (e) {
          if (e instanceof ConflictException) {
            throw new ConflictException({
              statusCode: 409,
              error: 'Conflict',
              message: `events[${index}]: ${e.message}`,
              index,
            });
          }
          throw e;
        }
      }
      return out;
    });

    const inserted = results.filter((r) => !r.idempotent).length;
    const rollupsRefreshed =
      inserted > 0
        ? await this.refreshRollups(
            items.filter((_, i) => !results[i].idempotent),
          )
        : false;

    return {
      ok: true,
      inserted,
      duplicates: results.length - inserted,
      rollupsRefreshed,
      results,
    };
  }

  /**
   * Record a daily total for a local calendar date.
   * We store occurred_at at "noon" America/Chicago to avoid DST-midnight edge cases.
   */
  async recordDailyTotal(input: {
    metricKey: string;
    date: string;
    value: number;
    unit: string;
    idempotencyKey?: string;
  }) {
    const occurredAt = `${input.date} 12:00:00 ${this.tzOffset()}`; // e.g. "2025-08-30 12:00:00 -05"
    return this.insertEvent({
      metricKey: input.metricKey,
      type: 'MetricRecorded',
      occurredAt,
      payload: { value: input.value, unit: input.unit },
      idempotencyKey: input.idempotencyKey,
      actor: 'api',
    });
  }

  /**
   * Add an increment (or, with a negative amount, a decrement) to a daily
   * total for a local calendar date.
   * We store occurred_at at "noon" America/Chicago to avoid DST-midnight edge cases.
   */
  async addDailyIncrement(input: {
    metricKey: string;
    date: string;
    amount: number;
    unit: string;
    idempotencyKey?: string;
  }) {
    const occurredAt = `${input.date} 12:00:00 ${this.tzOffset()}`; // noon local
    return this.insertEvent({
      metricKey: input.metricKey,
      type: 'MetricIncremented',
      occurredAt,
      payload: { value: input.amount, unit: input.unit },
      idempotencyKey: input.idempotencyKey,
      actor: 'api',
    });
  }

  /**
   * Read time series from ca_daily between from..to
   */
  async series(metricKey: string, fromIso?: string, toIso?: string) {
    const r = await this.pool.query(
      `SELECT bucket_start AS time, value
         FROM ca_daily
        WHERE metric_key = $1
          AND ($2::timestamptz IS NULL OR bucket_start >= $2::timestamptz)
          AND ($3::timestamptz IS NULL OR bucket_start <  $3::timestamptz)
        ORDER BY bucket_start`,
      [metricKey, fromIso ?? null, toIso ?? null],
    );
    return r.rows;
  }

  /**
   * Insert one event inside an open transaction.
   * - Idempotency key already claimed: return the event it points at.
   * - eventId already stored with the same metric, type, time and payload:
   *   treat as a replay and return it (idempotent).
   * - eventId already stored with different content: 409.
   */
  private async insertOne(
    client: PoolClient,
    input: NewEvent,
  ): Promise<InsertResult> {
    if (input.idempotencyKey) {
      const claimed = await client.query<{ event_id: string }>(
        `SELECT event_id FROM command_ids WHERE command_id = $1::uuid`,
        [input.idempotencyKey],
      );
      if (claimed.rows[0]) {
        return { eventId: claimed.rows[0].event_id, idempotent: true };
      }
    }

    const eventId = input.eventId ?? randomUUID();
    const payload = JSON.stringify(input.payload);

    if (input.eventId) {
      // event_id is not unique on its own (the hypertable PK is
      // (event_id, occurred_at)), so look it up across all times.
      const existing = await client.query<{ n: number; same: boolean | null }>(
        `SELECT count(*)::int AS n,
                bool_or(metric_key = $2
                        AND type = $3
                        AND occurred_at = $4::timestamptz
                        AND payload = $5::jsonb) AS same
           FROM events
          WHERE event_id = $1::uuid`,
        [eventId, input.metricKey, input.type, input.occurredAt, payload],
      );
      if (existing.rows[0].n > 0) {
        if (existing.rows[0].same) return { eventId, idempotent: true };
        throw new ConflictException(
          `eventId ${eventId} already exists with different content`,
        );
      }
    }

    await client.query(
      `INSERT INTO events (event_id, metric_key, type, actor, occurred_at, recorded_at, payload, command_id)
       VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, COALESCE($6::timestamptz, now()), $7::jsonb, $8::uuid)`,
      [
        eventId,
        input.metricKey,
        input.type,
        input.actor ?? 'api',
        input.occurredAt,
        input.recordedAt ?? null,
        payload,
        input.idempotencyKey ?? null,
      ],
    );

    if (input.idempotencyKey) {
      await client.query(
        `INSERT INTO command_ids (command_id, event_id) VALUES ($1::uuid, $2::uuid)`,
        [input.idempotencyKey, eventId],
      );
    }

    return { eventId, idempotent: false };
  }

  private async inTransaction<T>(
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (e: unknown) {
        await client.query('ROLLBACK').catch(() => undefined);
        if (isUniqueViolation(e) && attempt < MAX_TX_ATTEMPTS) continue;
        if (e instanceof HttpException) throw e;
        if (isUniqueViolation(e)) {
          throw new ConflictException('concurrent write conflict; retry');
        }
        throw new BadRequestException(
          (e as Error | null)?.message ?? 'insert failed',
        );
      } finally {
        client.release();
      }
    }
  }

  /**
   * The continuous-aggregate policies only refresh recent windows (ca_daily:
   * the last 32 days), and real-time aggregation only covers time after the
   * materialization watermark. Backfilled events older than that would never
   * show up, so refresh the affected buckets explicitly after a batch commit.
   * Best effort: the events are already committed if this fails.
   */
  private async refreshRollups(items: NewEvent[]): Promise<boolean> {
    const times = items.map((i) => new Date(i.occurredAt).getTime());
    const from = new Date(Math.min(...times)).toISOString();
    const to = new Date(Math.max(...times)).toISOString();
    try {
      // Daily first: the monthly, quarterly and yearly rollups are built on
      // ca_daily.
      //
      // The window is padded by one bucket on each side. TimescaleDB 2.32
      // refuses an exactly aligned single-bucket window for the time-zoned
      // 3-month buckets ("refresh window must cover at least one bucket ...
      // or use at least two buckets").
      //
      // The end is clamped to the bucket holding now() - 1 day, the same bound
      // as the policies' end_offset. Refreshing a bucket that is still open
      // moves the watermark past now(). ca_daily's real-time aggregation only
      // covers time after the watermark, so everything written later that
      // day stays invisible until the policy reaches it a day later.
      //
      // Buckets that aren't closed yet need no refresh here: real-time
      // aggregation and the policies cover them. A view is skipped unless its
      // window spans at least two buckets, which also keeps the quarterly
      // view valid.
      for (const [view, width] of ROLLUPS) {
        const w = await this.pool.query<{ start: string; end: string }>(
          `/* rollup window */
           SELECT start, "end" FROM (
             SELECT
               time_bucket($1::interval, $2::timestamptz, 'America/Chicago') - $1::interval AS start,
               LEAST(
                 time_bucket($1::interval, $3::timestamptz, 'America/Chicago') + 2 * $1::interval,
                 time_bucket($1::interval, now() - interval '1 day', 'America/Chicago')
               ) AS "end"
           ) w
           WHERE "end" >= start + 2 * $1::interval`,
          [width, from, to],
        );
        if (w.rows.length === 0) continue;
        await this.pool.query(
          `CALL refresh_continuous_aggregate($1::regclass, $2::timestamptz, $3::timestamptz)`,
          [view, w.rows[0].start, w.rows[0].end],
        );
      }
      return true;
    } catch (e: unknown) {
      this.logger.warn(
        `rollup refresh for ${from}..${to} failed: ${(e as Error).message}`,
      );
      return false;
    }
  }

  private tzOffset(): string {
    // simple offset string for America/Chicago at runtime
    const now = new Date();
    const minutes = now.getTimezoneOffset(); // in minutes, e.g. 300 or 360
    const sign = minutes > 0 ? '-' : '+';
    const mm = Math.abs(minutes);
    const hh = String(Math.floor(mm / 60)).padStart(2, '0');
    const m = String(mm % 60).padStart(2, '0');
    return `${sign}${hh}:${m}`;
  }
}
