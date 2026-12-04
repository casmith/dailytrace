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

/** The Authentik session has lapsed; the page is reloading into the login flow. */
export class SessionExpiredError extends Error {
  constructor() {
    super("Your session expired. Signing you in again…");
    this.name = "SessionExpiredError";
  }
}

const RELOAD_GUARD_KEY = "dailytrace-session-reload";
const RELOAD_GUARD_MS = 30_000;

/** Indirection so tests can observe reloads (jsdom can't reload). */
export const navigation = {
  reload: () => window.location.reload(),
};

function reloadIntoLogin(): void {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) ?? 0);
    // A second redirect right after a reload isn't a lapsed session (login
    // would have fixed it). Don't loop; let the caller show its error.
    if (Date.now() - last < RELOAD_GUARD_MS) return;
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // storage blocked: reload anyway
  }
  navigation.reload();
}

/**
 * fetch for API calls.
 *
 * The app sits behind the Authentik proxy outpost. Once its session lapses,
 * the outpost answers every request with a redirect into the login flow on
 * auth.kalde.in. fetch can't follow that redirect (it is cross-site and has
 * no CORS), so the call failed and the page showed "Couldn't reach the API".
 *
 * With `redirect: "manual"` that redirect comes back as an opaque redirect,
 * which can be recognised. The page then reloads. A reload is a top-level
 * navigation, so the outpost can send it through login and back here.
 */
async function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(url, { ...init, redirect: "manual" });
  if (res.type === "opaqueredirect" || res.status === 401) {
    reloadIntoLogin();
    throw new SessionExpiredError();
  }
  return res;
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
  const res = await apiFetch(
    `${BACKEND_URL}/metrics/${encodeURIComponent(metricKey)}/series${query}`,
    { signal },
  );
  if (!res.ok) throw new Error(`Series request failed (${res.status})`);
  return mapSeries(await res.json());
}

/** Sets the total for a day. The API treats this as last-write-wins. */
export async function recordDailyTotal(date: DateKey, value: number): Promise<void> {
  const res = await apiFetch(`${BACKEND_URL}/commands/record-daily-total`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ metricKey: METRIC_KEY, date, value, unit: UNIT }),
  });
  if (!res.ok) throw new Error(`Check-in failed (${res.status})`);
}
