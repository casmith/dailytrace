import { BACKEND_URL, METRIC_KEY, UNIT } from "./config";
import { DateKey } from "./date";
import { Entry } from "./stats";

interface SeriesRow {
  time: string;
  value: number | string;
}

/**
 * Maps `/metrics/{key}/series` rows to entries, newest first.
 *
 * Values are clamped at zero: decrements (a reopened task) can take a day's
 * count below zero, which means nothing on a chart.
 */
export function mapSeries(rows: SeriesRow[]): Entry[] {
  return rows
    .map((row) => ({
      date: row.time.slice(0, 10) as DateKey,
      value: Math.max(0, Number(row.value)),
    }))
    .filter((entry) => Number.isFinite(entry.value))
    .sort((a, b) => b.date.localeCompare(a.date));
}

export interface SeriesOptions {
  /** First day to include, `YYYY-MM-DD`. Omit for all history. */
  from?: DateKey;
  /** Day to stop before, `YYYY-MM-DD`. Omit for up to now. */
  to?: DateKey;
  signal?: AbortSignal;
}

export async function fetchSeries(
  metricKey: string = METRIC_KEY,
  { from, to, signal }: SeriesOptions = {},
): Promise<Entry[]> {
  const params = new URLSearchParams();
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  const query = params.toString() ? `?${params}` : "";
  const res = await fetch(
    `${BACKEND_URL}/metrics/${encodeURIComponent(metricKey)}/series${query}`,
    { signal },
  );
  if (!res.ok) throw new Error(`Series request failed (${res.status})`);
  return mapSeries(await res.json());
}

/** Sets the total for a day. The API treats this as last-write-wins. */
export async function recordDailyTotal(date: DateKey, value: number): Promise<void> {
  const res = await fetch(`${BACKEND_URL}/commands/record-daily-total`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ metricKey: METRIC_KEY, date, value, unit: UNIT }),
  });
  if (!res.ok) throw new Error(`Check-in failed (${res.status})`);
}
