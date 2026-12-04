"use client";

import React, { useEffect, useMemo, useState } from "react";
import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Skeleton from "@mui/material/Skeleton";
import { Section } from "@/components/Section";
import { MetricChart } from "@/components/MetricChart";
import { SessionExpiredError, fetchSeries } from "@/lib/api";
import { DateKey, formatDay } from "@/lib/date";
import {
  MetricDefinition,
  chartStyle,
  emptyDayOf,
  formatGoal,
  formatValue,
  meetsGoal,
  unitLabel,
} from "@/lib/metrics";
import { EntryMap, dailyValues, summarizeMetric, toEntryMap, trendTone } from "@/lib/stats";
import { v } from "@/theme/tokens";

/** Days in the sparkline. */
const CHART_DAYS = 14;
/** Days in each period the trend compares. */
const PERIOD = 7;

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; map: EntryMap };

/**
 * Fetches a metric's series once per mount (and again only on an explicit
 * retry). The request is aborted if the card unmounts first.
 */
function useSeries(key: string): [Load, () => void] {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchSeries(key, { signal: controller.signal })
      .then((entries) => setLoad({ status: "ready", map: toEntryMap(entries) }))
      .catch((e: unknown) => {
        // A lapsed session reloads the page into login; stay on the skeleton.
        if (e instanceof SessionExpiredError) return;
        if (!controller.signal.aborted) setLoad({ status: "error" });
      });
    return () => controller.abort();
  }, [key, attempt]);

  const retry = () => {
    setLoad({ status: "loading" });
    setAttempt((n) => n + 1);
  };
  return [load, retry];
}

const TONE = { good: v("clear"), bad: v("over"), neutral: v("ink-3") } as const;

export function MetricCard({ metric, todayKey }: { metric: MetricDefinition; todayKey: DateKey }) {
  const [load, retry] = useSeries(metric.key);
  const map = load.status === "ready" ? load.map : null;

  const summary = useMemo(
    () => (map ? summarizeMetric(map, metric, todayKey, PERIOD) : null),
    [map, metric, todayKey],
  );
  const days = useMemo(
    () => (map ? dailyValues(map, emptyDayOf(metric), todayKey, CHART_DAYS) : []),
    [map, metric, todayKey],
  );

  const hasData = summary?.latest != null;
  // Counts report today; snapshots report their latest reading, dated if it isn't today's.
  const headline = !summary
    ? undefined
    : metric.kind === "count"
      ? summary.today
      : summary.latest?.value;
  const staleDate =
    metric.kind === "snapshot" && summary?.latest && summary.latest.date !== todayKey
      ? formatDay(summary.latest.date, todayKey)
      : null;

  const change =
    summary && summary.current !== null && summary.previous !== null
      ? summary.current - summary.previous
      : null;

  return (
    <Section title={metric.label} aside={<GoalBadge metric={metric} today={headline} />}>
      <Box sx={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          {load.status === "loading" ? (
            <Skeleton variant="text" width={64} height={34} sx={{ transform: "none" }} />
          ) : (
            <Box sx={{ display: "flex", alignItems: "baseline", gap: 0.75 }}>
              <Box
                className="dt-num"
                sx={{ fontSize: 30, fontWeight: 500, lineHeight: 1, letterSpacing: "-0.03em" }}
              >
                {headline === undefined ? "—" : formatValue(metric, headline)}
              </Box>
              <Box sx={{ fontSize: 12, color: v("ink-3") }}>
                {headline === undefined
                  ? metric.kind === "count"
                    ? "today"
                    : "now"
                  : `${unitLabel(metric, headline)} ${metric.kind === "count" ? "today" : staleDate ? `on ${staleDate}` : "now"}`}
              </Box>
            </Box>
          )}

          <Box sx={{ mt: 0.9, fontSize: 11.5, color: v("ink-3"), minHeight: 18 }}>
            {load.status === "loading" ? (
              <Skeleton variant="text" width={140} />
            ) : load.status === "error" ? (
              <>
                Couldn&apos;t load this metric.{" "}
                <ButtonBase
                  onClick={retry}
                  sx={{ fontSize: "inherit", color: v("accent"), verticalAlign: "baseline" }}
                >
                  Retry
                </ButtonBase>
              </>
            ) : !hasData ? (
              "No data yet"
            ) : (
              <Trend metric={metric} current={summary!.current} change={change} />
            )}
          </Box>
        </Box>

        {load.status === "loading" ? (
          <Skeleton variant="rounded" width={140} height={48} />
        ) : (
          <MetricChart
            days={days}
            style={chartStyle(metric)}
            goal={metric.goal}
            label={chartLabel(metric, days, hasData)}
          />
        )}
      </Box>

      {metric.goal && summary && hasData && (
        <Box sx={{ mt: 1.25, fontSize: 11, color: v("ink-3") }}>
          Met{" "}
          <b className="dt-num" style={{ color: v("ink-2"), fontWeight: 500 }}>
            {summary.goalDays30}
          </b>{" "}
          of {summary.knownDays30} days in the last 30
          {metric.streak && (
            <>
              {" · "}streak{" "}
              <b className="dt-num" style={{ color: v("ink-2"), fontWeight: 500 }}>
                {summary.streak}
              </b>
              {" · "}best{" "}
              <b className="dt-num" style={{ color: v("ink-2"), fontWeight: 500 }}>
                {summary.best}
              </b>
            </>
          )}
        </Box>
      )}
    </Section>
  );
}

function Trend({
  metric,
  current,
  change,
}: {
  metric: MetricDefinition;
  current: number | null;
  change: number | null;
}) {
  const what = metric.kind === "count" ? "last 7d" : "avg last 7d";
  return (
    <>
      <span className="dt-num" style={{ color: v("ink-2") }}>
        {current === null ? "—" : formatValue(metric, current)}
      </span>{" "}
      {what}
      {change !== null && (
        <>
          {" · "}
          <span className="dt-num" style={{ color: TONE[trendTone(metric, change)] }}>
            {change === 0 ? "±0" : `${change > 0 ? "▲" : "▼"} ${formatValue(metric, Math.abs(change))}`}
          </span>{" "}
          vs prior 7d
        </>
      )}
    </>
  );
}

function GoalBadge({ metric, today }: { metric: MetricDefinition; today: number | undefined }) {
  const goal = metric.goal;
  if (!goal) return null;
  let color: string = v("ink-3");
  if (today !== undefined) {
    if (meetsGoal(today, goal)) color = v("clear");
    // A count chasing a higher goal is still climbing until the day ends.
    else if (!(metric.kind === "count" && goal.direction === "higher")) color = v("over");
  }
  return (
    <Box
      className="dt-num"
      sx={{ display: "flex", alignItems: "center", gap: 0.6, fontSize: 11, color: v("ink-3") }}
    >
      <Box component="span" sx={{ width: 7, height: 7, borderRadius: "50%", background: color }} />
      goal {formatGoal(goal)}
    </Box>
  );
}

function chartLabel(metric: MetricDefinition, days: { value: number | undefined }[], hasData: boolean) {
  if (!hasData) return `${metric.label}: no data yet`;
  const values = days.map((d) => (d.value === undefined ? "none" : formatValue(metric, d.value)));
  return `${metric.label}, last ${days.length} days: ${values.join(", ")}`;
}
