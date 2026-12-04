import { DateKey, shiftKey } from "./date";
import {
  EmptyDay,
  MetricDefinition,
  MetricGoal,
  emptyDayOf,
  meetsGoal,
} from "./metrics";

export interface Entry {
  date: DateKey;
  value: number;
}

/** Day -> value. A day with no data is simply absent. */
export type EntryMap = Record<DateKey, number>;

export function toEntryMap(entries: Entry[]): EntryMap {
  const map: EntryMap = {};
  for (const e of entries) map[e.date] = e.value;
  return map;
}

/** The most recent day that actually has a check-in, at or before today. */
export function lastLoggedDate(map: EntryMap, todayKey: DateKey): DateKey | null {
  let latest: DateKey | null = null;
  for (const key of Object.keys(map)) {
    if (key <= todayKey && (latest === null || key > latest)) latest = key;
  }
  return latest;
}

/**
 * The day the check-in form should open on: the day after your last actual
 * check-in, never later than today.
 *
 * It deliberately does not hunt for the earliest hole in the history — a gap
 * from a week you were away stays a gap until you step back to it on purpose.
 */
export function nextCheckinDate(map: EntryMap, todayKey: DateKey): DateKey {
  const last = lastLoggedDate(map, todayKey);
  if (!last) return todayKey;
  const next = shiftKey(last, 1);
  return next > todayKey ? todayKey : next;
}

/** The earliest day with data, at or before today. */
export function firstLoggedDate(map: EntryMap, todayKey: DateKey): DateKey | null {
  let earliest: DateKey | null = null;
  for (const key of Object.keys(map)) {
    if (key <= todayKey && (earliest === null || key < earliest)) earliest = key;
  }
  return earliest;
}

/**
 * The value that stands for a day. A logged day is its value. A day without
 * data is a gap (`undefined`), except for `zero` metrics once their history
 * has begun, where a quiet day counts as zero.
 */
export function dayValue(
  map: EntryMap,
  key: DateKey,
  emptyDay: EmptyDay,
  firstKey: DateKey | null,
): number | undefined {
  const value = map[key];
  if (value !== undefined) return value;
  if (emptyDay === "zero" && firstKey !== null && key >= firstKey) return 0;
  return undefined;
}

/** How a streak is judged: the goal each day must meet, and what a missing day means. */
export interface StreakRule {
  goal: MetricGoal;
  emptyDay: EmptyDay;
}

/** The drinks rule: at or under the cap, and a day without a check-in breaks the run. */
const capRule = (cap: number): StreakRule => ({
  goal: { target: cap, direction: "lower" },
  emptyDay: "gap",
});

/**
 * Consecutive days meeting the goal.
 *
 * `gap` metrics count back from the last logged day, so not having checked in
 * yet today doesn't end the run. `zero` metrics count back from today, but a
 * today that doesn't meet the goal *yet* is skipped rather than ending the
 * run: a count can still climb before midnight.
 */
export function currentGoalStreak(map: EntryMap, rule: StreakRule, todayKey: DateKey): number {
  const first = firstLoggedDate(map, todayKey);
  if (first === null) return 0;

  let key: DateKey | null;
  if (rule.emptyDay === "gap") {
    key = lastLoggedDate(map, todayKey);
  } else {
    const today = dayValue(map, todayKey, rule.emptyDay, first) as number;
    key = meetsGoal(today, rule.goal) ? todayKey : shiftKey(todayKey, -1);
  }

  let days = 0;
  while (key && key >= first) {
    const value = dayValue(map, key, rule.emptyDay, first);
    if (value === undefined || !meetsGoal(value, rule.goal)) break;
    days += 1;
    key = shiftKey(key, -1);
  }
  return days;
}

/** The longest run of days meeting the goal anywhere in the history. A gap breaks a run. */
export function longestGoalStreak(map: EntryMap, rule: StreakRule, todayKey: DateKey): number {
  const first = firstLoggedDate(map, todayKey);
  if (first === null) return 0;
  const end = rule.emptyDay === "gap" ? (lastLoggedDate(map, todayKey) as DateKey) : todayKey;

  let cursor = first;
  let best = 0;
  let run = 0;
  while (cursor <= end) {
    const value = dayValue(map, cursor, rule.emptyDay, first);
    if (value !== undefined && meetsGoal(value, rule.goal)) {
      run += 1;
      if (run > best) best = run;
    } else {
      run = 0;
    }
    cursor = shiftKey(cursor, 1);
  }
  return best;
}

/** Consecutive days at or under `cap`, counting back from the last check-in. */
export function currentStreak(map: EntryMap, cap: number, todayKey: DateKey): number {
  return currentGoalStreak(map, capRule(cap), todayKey);
}

/** The longest such run anywhere in the history. A missing day breaks a run. */
export function longestStreak(map: EntryMap, cap: number, todayKey: DateKey): number {
  return longestGoalStreak(map, capRule(cap), todayKey);
}

export interface Summary {
  /** Drinks logged in the last 7 days. */
  total7: number;
  /** Average per logged day over the last 7 days; null when nothing is logged. */
  average7: number | null;
  /** Days with zero drinks in the last 30. */
  dry30: number;
  /** Days over the cap in the last 30. */
  over30: number;
}

function valuesInWindow(map: EntryMap, todayKey: DateKey, days: number): number[] {
  const values: number[] = [];
  for (let i = 0; i < days; i++) {
    const value = map[shiftKey(todayKey, -i)];
    if (value !== undefined) values.push(value);
  }
  return values;
}

export function summarize(map: EntryMap, cap: number, todayKey: DateKey): Summary {
  const week = valuesInWindow(map, todayKey, 7);
  const month = valuesInWindow(map, todayKey, 30);
  const total7 = week.reduce((a, b) => a + b, 0);
  return {
    total7,
    average7: week.length ? total7 / week.length : null,
    dry30: month.filter((v) => v === 0).length,
    over30: month.filter((v) => v > cap).length,
  };
}

export interface DayValue {
  date: DateKey;
  /** `undefined` for a gap. */
  value: number | undefined;
}

/** The `days` days ending on `endKey`, oldest first, valued as `dayValue` does. */
export function dailyValues(
  map: EntryMap,
  emptyDay: EmptyDay,
  endKey: DateKey,
  days: number,
): DayValue[] {
  const first = firstLoggedDate(map, endKey);
  const out: DayValue[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = shiftKey(endKey, -i);
    out.push({ date, value: dayValue(map, date, emptyDay, first) });
  }
  return out;
}

export interface MetricSummary {
  /** Today's total (counts) or reading (snapshots); `undefined` when unknown. */
  today: number | undefined;
  /** The most recent known day at or before today. */
  latest: { date: DateKey; value: number } | null;
  /**
   * The last `period` days: their total for counts, their average for
   * snapshots. `null` when none of those days is known.
   */
  current: number | null;
  /** The same for the `period` days before that. */
  previous: number | null;
  /** Average per known day over the last `period` days. */
  average: number | null;
  /** Known days in the last 30. */
  knownDays30: number;
  /** Days at zero in the last 30. */
  zeroDays30: number;
  /** Days meeting the goal in the last 30; 0 without a goal. */
  goalDays30: number;
  /** Current and longest goal streaks; 0 without a goal. */
  streak: number;
  best: number;
}

function known(values: DayValue[]): number[] {
  return values.map((d) => d.value).filter((v): v is number => v !== undefined);
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

function aggregate(metric: MetricDefinition, values: number[]): number | null {
  if (values.length === 0) return null;
  return metric.kind === "count" ? sum(values) : sum(values) / values.length;
}

/** Per-metric stats that respect the metric's kind, empty-day meaning and goal direction. */
export function summarizeMetric(
  map: EntryMap,
  metric: MetricDefinition,
  todayKey: DateKey,
  period = 7,
): MetricSummary {
  const emptyDay = emptyDayOf(metric);
  const recent = dailyValues(map, emptyDay, todayKey, period);
  const before = dailyValues(map, emptyDay, shiftKey(todayKey, -period), period);
  const month = known(dailyValues(map, emptyDay, todayKey, 30));
  const recentKnown = known(recent);

  let latest: MetricSummary["latest"] = null;
  for (let i = recent.length - 1; i >= 0 && !latest; i--) {
    const { date, value } = recent[i];
    if (value !== undefined) latest = { date, value };
  }
  if (!latest) {
    const date = lastLoggedDate(map, todayKey);
    if (date) latest = { date, value: map[date] };
  }

  const goal = metric.goal;
  const rule = goal ? { goal, emptyDay } : null;

  return {
    today: recent[recent.length - 1]?.value,
    latest,
    current: aggregate(metric, recentKnown),
    previous: aggregate(metric, known(before)),
    average: recentKnown.length ? sum(recentKnown) / recentKnown.length : null,
    knownDays30: month.length,
    zeroDays30: month.filter((v) => v === 0).length,
    goalDays30: goal ? month.filter((v) => meetsGoal(v, goal)).length : 0,
    streak: rule ? currentGoalStreak(map, rule, todayKey) : 0,
    best: rule ? longestGoalStreak(map, rule, todayKey) : 0,
  };
}

/** Whether a change between periods is good news, given the goal's direction. */
export function trendTone(
  metric: MetricDefinition,
  change: number,
): "good" | "bad" | "neutral" {
  if (!metric.goal || change === 0) return "neutral";
  const better = metric.goal.direction === "lower" ? change < 0 : change > 0;
  return better ? "good" : "bad";
}
