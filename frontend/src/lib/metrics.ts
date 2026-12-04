/**
 * The metrics this UI knows how to show.
 *
 * The API is metric-agnostic and has no endpoint for metric metadata, so the
 * labels, units, goals and chart styles live here. Adding a metric to the
 * dashboard is one entry in `METRICS`; the card section picks it up.
 */

/**
 * - `count`: a quantity per day (drinks had, tasks completed). Sent as
 *   `MetricIncremented` events that sum over the day, or as a recorded daily
 *   total. Periods are compared by their totals.
 * - `snapshot`: a level read at some point in the day (tasks open). Sent as
 *   `MetricRecorded`; the last reading of the day wins. Periods are compared
 *   by their averages.
 */
export type MetricKind = "count" | "snapshot";

/** Which way is better. */
export type GoalDirection = "lower" | "higher";

/** A daily goal: `value <= target` when lower is better, `>= target` when higher is. */
export interface MetricGoal {
  target: number;
  direction: GoalDirection;
}

/**
 * What a day with no data means.
 * - `gap`: nothing is known (no check-in, no reading). It breaks streaks and
 *   is left out of averages.
 * - `zero`: nothing happened. Counts fed by increments only send events when
 *   something happens, so a quiet day has no bucket at all.
 */
export type EmptyDay = "gap" | "zero";

export interface MetricDefinition {
  /** The `metric_key` events are recorded under. */
  key: string;
  label: string;
  kind: MetricKind;
  /** Singular unit, as sent with events ("drink", "task"). */
  unit: string;
  /** Plural unit; defaults to `${unit}s`. */
  unitPlural?: string;
  /** Decimal places for averages and other derived values. Raw values are shown as-is. */
  decimals?: number;
  goal?: MetricGoal;
  /** Defaults to `bar` for counts and `line` for snapshots. */
  chart?: "bar" | "line";
  /** Show the goal streak (current and best run of days meeting the goal). */
  streak?: boolean;
  /** Defaults to `zero` for counts and `gap` for snapshots. */
  emptyDay?: EmptyDay;
  /** The metric the streak hero and check-in are built around. Exactly one. */
  hero?: boolean;
}

export const METRICS: MetricDefinition[] = [
  {
    key: "alcoholic_drinks",
    label: "Standard drinks",
    kind: "count",
    unit: "drink",
    goal: { target: 4, direction: "lower" },
    streak: true,
    // A check-in is a recorded daily total; a day without one is unknown.
    emptyDay: "gap",
    hero: true,
  },
  {
    key: "tasks.completed",
    label: "Tasks completed",
    kind: "count",
    unit: "task",
    goal: { target: 3, direction: "higher" },
    streak: true,
  },
  {
    key: "tasks.created",
    label: "Tasks created",
    kind: "count",
    unit: "task",
  },
  {
    // Open tasks deleted, i.e. pruned backlog (deleting a done task doesn't count).
    key: "tasks.deleted",
    label: "Tasks pruned",
    kind: "count",
    unit: "task",
  },
  {
    key: "tasks.open",
    label: "Open tasks",
    kind: "snapshot",
    unit: "task",
  },
  {
    key: "tasks.overdue",
    label: "Overdue tasks",
    kind: "snapshot",
    unit: "task",
    goal: { target: 0, direction: "lower" },
    streak: true,
  },
  {
    key: "tasks.inbox",
    label: "Inbox",
    kind: "snapshot",
    unit: "task",
    goal: { target: 5, direction: "lower" },
  },
];

export const HERO_METRIC: MetricDefinition = (() => {
  const hero = METRICS.find((m) => m.hero);
  if (!hero) throw new Error("METRICS needs one entry with hero: true");
  return hero;
})();

/** Everything that gets a card rather than the hero treatment. */
export const CARD_METRICS: MetricDefinition[] = METRICS.filter((m) => !m.hero);

export const chartStyle = (m: MetricDefinition) => m.chart ?? (m.kind === "count" ? "bar" : "line");

export const emptyDayOf = (m: MetricDefinition): EmptyDay =>
  m.emptyDay ?? (m.kind === "count" ? "zero" : "gap");

export function unitLabel(m: MetricDefinition, value: number): string {
  return value === 1 ? m.unit : (m.unitPlural ?? `${m.unit}s`);
}

/** Whole numbers stay whole; anything fractional gets the metric's decimals (default 1). */
export function formatValue(m: MetricDefinition, value: number): string {
  if (Number.isInteger(value)) return String(value);
  return value.toFixed(m.decimals ?? 1);
}

/** "≤ 4" or "≥ 3". */
export function formatGoal(goal: MetricGoal): string {
  return `${goal.direction === "lower" ? "≤" : "≥"} ${goal.target}`;
}

export function meetsGoal(value: number, goal: MetricGoal): boolean {
  return goal.direction === "lower" ? value <= goal.target : value >= goal.target;
}
