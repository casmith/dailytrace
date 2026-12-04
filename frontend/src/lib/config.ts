import { HERO_METRIC } from "./metrics";

/** The metric the hero and check-in track. The API itself is metric-agnostic. */
export const METRIC_KEY = HERO_METRIC.key;

export const UNIT = HERO_METRIC.unit;

/** Daily cap the activity map and streak are measured against. */
export const DAILY_CAP = HERO_METRIC.goal?.target ?? 4;

/** How much history the activity map shows. */
export const HISTORY_DAYS = 364;

export const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL
  ? `${process.env.NEXT_PUBLIC_BACKEND_URL}/api`
  : "https://dailytrace.kalde.in/api";
