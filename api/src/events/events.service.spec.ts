import { ConflictException } from '@nestjs/common';
import { Pool } from 'pg';
import { EventsService, NewEvent } from './events.service';

type Row = {
  event_id: string;
  metric_key: string;
  type: string;
  occurred_at: number;
  payload: string;
};

/**
 * Minimal in-memory stand-in for the pg Pool, understanding just the
 * statements EventsService issues. BEGIN snapshots state, ROLLBACK restores.
 */
class FakePool {
  events: Row[] = [];
  commands = new Map<string, string>();
  statements: string[] = [];
  refreshes: unknown[][] = [];
  windowOpen = false;
  failInsertOnce: { code: string } | null = null;
  private snapshot: { events: Row[]; commands: Map<string, string> } | null =
    null;

  connect() {
    return Promise.resolve({
      query: (sql: string, params?: unknown[]) => this.query(sql, params),
      release: () => undefined,
    });
  }

  query(sql: string, params: unknown[] = []) {
    const s = sql.replace(/\s+/g, ' ').trim();
    this.statements.push(s.split(' ').slice(0, 3).join(' '));
    const ok = (rows: unknown[] = []) => Promise.resolve({ rows });

    if (s === 'BEGIN') {
      this.snapshot = {
        events: [...this.events],
        commands: new Map(this.commands),
      };
      return ok();
    }
    if (s === 'COMMIT') return ok();
    if (s === 'ROLLBACK') {
      if (this.snapshot) {
        this.events = this.snapshot.events;
        this.commands = this.snapshot.commands;
      }
      return ok();
    }
    if (s.startsWith('SELECT event_id FROM command_ids')) {
      const id = this.commands.get(params[0] as string);
      return ok(id ? [{ event_id: id }] : []);
    }
    if (s.startsWith('SELECT count(*)::int AS n')) {
      const [id, key, type, at, payload] = params as string[];
      const matches = this.events.filter((e) => e.event_id === id);
      return ok([
        {
          n: matches.length,
          same: matches.length
            ? matches.some(
                (e) =>
                  e.metric_key === key &&
                  e.type === type &&
                  e.occurred_at === Date.parse(at) &&
                  e.payload === payload,
              )
            : null,
        },
      ]);
    }
    if (s.startsWith('INSERT INTO events')) {
      if (this.failInsertOnce) {
        const err = this.failInsertOnce;
        this.failInsertOnce = null;
        return Promise.reject(Object.assign(new Error('dup'), err));
      }
      const [id, key, type, , at, , payload] = params as string[];
      const occurredAt = Date.parse(at);
      if (
        this.events.some(
          (e) => e.event_id === id && e.occurred_at === occurredAt,
        )
      ) {
        return Promise.reject(
          Object.assign(new Error('duplicate key'), { code: '23505' }),
        );
      }
      this.events.push({
        event_id: id,
        metric_key: key,
        type,
        occurred_at: occurredAt,
        payload,
      });
      return ok();
    }
    if (s.startsWith('INSERT INTO command_ids')) {
      const [cmd, id] = params as string[];
      if (this.commands.has(cmd)) {
        return Promise.reject(
          Object.assign(new Error('duplicate key'), { code: '23505' }),
        );
      }
      this.commands.set(cmd, id);
      return ok();
    }
    if (s.startsWith('/* rollup window */')) {
      // Echo the input range back as the window; tests can close it via
      // windowOpen to simulate events that only touch still-open buckets.
      if (this.windowOpen) return Promise.resolve({ rows: [], rowCount: 0 });
      const [, from, to] = params as string[];
      return Promise.resolve({ rows: [{ start: from, end: to }], rowCount: 1 });
    }
    if (s.startsWith('CALL refresh_continuous_aggregate')) {
      this.refreshes.push(params);
      return ok();
    }
    return Promise.reject(new Error(`unexpected SQL: ${s}`));
  }
}

const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const KEY_A = 'aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa';
const KEY_B = 'bbbbbbbb-bbbb-5bbb-8bbb-bbbbbbbbbbbb';

const completed = (over: Partial<NewEvent> = {}): NewEvent => ({
  metricKey: 'tasks.completed',
  type: 'MetricIncremented',
  actor: 'opentodo',
  occurredAt: '2026-12-01T15:00:00.000Z',
  payload: { value: 1, unit: 'task' },
  ...over,
});

describe('EventsService', () => {
  let pool: FakePool;
  let svc: EventsService;

  beforeEach(() => {
    pool = new FakePool();
    svc = new EventsService(pool as unknown as Pool);
  });

  describe('insertEvent', () => {
    it('stores a decrement', async () => {
      const r = await svc.insertEvent(
        completed({ payload: { value: -1, unit: 'task' } }),
      );
      expect(r.ok).toBe(true);
      expect(pool.events).toHaveLength(1);
      expect(JSON.parse(pool.events[0].payload)).toEqual({
        value: -1,
        unit: 'task',
      });
    });

    it('returns the original event for a replayed idempotency key', async () => {
      const first = await svc.insertEvent(completed({ idempotencyKey: KEY_A }));
      const again = await svc.insertEvent(completed({ idempotencyKey: KEY_A }));
      expect(again).toEqual({
        ok: true,
        eventId: first.eventId,
        idempotent: true,
      });
      expect(pool.events).toHaveLength(1);
    });

    it('is idempotent for a replayed eventId with the same key', async () => {
      // used to fall through to the INSERT and hit the primary key
      await svc.insertEvent(
        completed({ eventId: EVENT_ID, idempotencyKey: KEY_A }),
      );
      const again = await svc.insertEvent(
        completed({ eventId: EVENT_ID, idempotencyKey: KEY_A }),
      );
      expect(again.idempotent).toBe(true);
      expect(pool.events).toHaveLength(1);
    });

    it('is idempotent for an identical duplicate eventId without a key', async () => {
      await svc.insertEvent(completed({ eventId: EVENT_ID }));
      const again = await svc.insertEvent(completed({ eventId: EVENT_ID }));
      expect(again).toEqual({ ok: true, eventId: EVENT_ID, idempotent: true });
      expect(pool.events).toHaveLength(1);
    });

    it('is idempotent for a duplicate eventId under a different key', async () => {
      await svc.insertEvent(
        completed({ eventId: EVENT_ID, idempotencyKey: KEY_A }),
      );
      const again = await svc.insertEvent(
        completed({ eventId: EVENT_ID, idempotencyKey: KEY_B }),
      );
      expect(again.idempotent).toBe(true);
      expect(pool.events).toHaveLength(1);
    });

    it('409s for a duplicate eventId with different content', async () => {
      await svc.insertEvent(completed({ eventId: EVENT_ID }));
      await expect(
        svc.insertEvent(
          completed({ eventId: EVENT_ID, payload: { value: 2, unit: 'task' } }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        svc.insertEvent(
          completed({
            eventId: EVENT_ID,
            occurredAt: '2026-12-02T15:00:00.000Z',
          }),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(pool.events).toHaveLength(1);
    });

    it('retries the transaction after losing a unique-key race', async () => {
      pool.failInsertOnce = { code: '23505' };
      const r = await svc.insertEvent(completed({ idempotencyKey: KEY_A }));
      expect(r.ok).toBe(true);
      expect(pool.events).toHaveLength(1);
      expect(pool.statements.filter((s) => s === 'BEGIN')).toHaveLength(2);
    });
  });

  describe('addDailyIncrement', () => {
    it('stores a negative amount as a MetricIncremented decrement', async () => {
      await svc.addDailyIncrement({
        metricKey: 'tasks.completed',
        date: '2026-12-01',
        amount: -1,
        unit: 'task',
      });
      expect(pool.events[0].type).toBe('MetricIncremented');
      expect(JSON.parse(pool.events[0].payload)).toMatchObject({ value: -1 });
    });
  });

  describe('insertBatch', () => {
    it('inserts all items in one transaction and refreshes rollups', async () => {
      const r = await svc.insertBatch([
        completed({ idempotencyKey: KEY_A }),
        completed({
          occurredAt: '2025-06-01T15:00:00.000Z',
          payload: { value: -1, unit: 'task' },
        }),
      ]);
      expect(r).toMatchObject({
        ok: true,
        inserted: 2,
        duplicates: 0,
        rollupsRefreshed: true,
      });
      expect(r.results.map((x) => x.idempotent)).toEqual([false, false]);
      expect(pool.statements.filter((s) => s === 'BEGIN')).toHaveLength(1);
      expect(pool.refreshes.map((p) => p[0])).toEqual([
        'ca_daily',
        'ca_monthly',
        'ca_quarterly',
        'ca_yearly',
      ]);
      expect(pool.refreshes[0].slice(1)).toEqual([
        '2025-06-01T15:00:00.000Z',
        '2026-12-01T15:00:00.000Z',
      ]);
    });

    it('skips the refresh when only still-open buckets are touched', async () => {
      pool.windowOpen = true;
      const r = await svc.insertBatch([completed({ idempotencyKey: KEY_A })]);
      expect(r).toMatchObject({ inserted: 1, rollupsRefreshed: true });
      expect(pool.refreshes).toHaveLength(0);
    });

    it('reports items already present and is safe to re-run', async () => {
      const batch = [
        completed({ idempotencyKey: KEY_A }),
        completed({ eventId: EVENT_ID }),
      ];
      await svc.insertBatch(batch);
      pool.refreshes = [];
      const again = await svc.insertBatch(batch);
      expect(again).toMatchObject({
        inserted: 0,
        duplicates: 2,
        rollupsRefreshed: false,
      });
      expect(again.results.every((x) => x.idempotent)).toBe(true);
      expect(pool.events).toHaveLength(2);
      expect(pool.refreshes).toHaveLength(0);
    });

    it('de-duplicates repeated keys within one batch', async () => {
      const r = await svc.insertBatch([
        completed({ idempotencyKey: KEY_A }),
        completed({ idempotencyKey: KEY_A }),
      ]);
      expect(r.results.map((x) => x.idempotent)).toEqual([false, true]);
      expect(pool.events).toHaveLength(1);
    });

    it('rolls back the whole batch on a conflicting item', async () => {
      await svc.insertEvent(completed({ eventId: EVENT_ID }));
      const err: unknown = await svc
        .insertBatch([
          completed({ idempotencyKey: KEY_A }),
          completed({
            eventId: EVENT_ID,
            payload: { value: 5, unit: 'task' },
          }),
        ])
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ConflictException);
      expect((err as ConflictException).getResponse()).toMatchObject({
        index: 1,
      });
      expect(pool.events).toHaveLength(1);
      expect(pool.commands.size).toBe(0);
    });
  });
});
