"use client";

import React from "react";
import { MetricGoal, meetsGoal } from "@/lib/metrics";
import { DayValue } from "@/lib/stats";
import { v } from "@/theme/tokens";

const W = 140;
const H = 48;
const PAD = 3;

interface Props {
  days: DayValue[];
  style: "bar" | "line";
  goal?: MetricGoal;
  label: string;
}

/** A sparkline: bars for counts, a line for snapshots, the goal as a dashed rule. */
export function MetricChart({ days, style, goal, label }: Props) {
  const values = days.map((d) => d.value).filter((x): x is number => x !== undefined);
  const max = Math.max(1, goal?.target ?? 0, ...values);
  const y = (value: number) => H - PAD - (value / max) * (H - PAD * 2);
  const step = W / days.length;
  const lastIndex = days.length - 1;

  return (
    <svg
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={label}
      style={{ display: "block", overflow: "visible", flex: "none" }}
    >
      <line x1={0} x2={W} y1={H - PAD} y2={H - PAD} stroke={v("line")} strokeWidth={1} />

      {style === "bar"
        ? days.map((d, i) => {
            if (d.value === undefined) return null;
            const top = Math.min(y(d.value), H - PAD - 1.5); // zero still shows a stub
            return (
              <rect
                key={d.date}
                x={i * step + step * 0.18}
                y={top}
                width={step * 0.64}
                height={H - PAD - top}
                rx={1.5}
                fill={barFill(d.value, goal, i === lastIndex)}
              />
            );
          })
        : linePaths(days, y, step).map((points, i) =>
            points.length === 1 ? (
              <circle key={i} cx={points[0][0]} cy={points[0][1]} r={1.8} fill={v("ramp-3")} />
            ) : (
              <polyline
                key={i}
                points={points.map((p) => p.join(",")).join(" ")}
                fill="none"
                stroke={v("ramp-3")}
                strokeWidth={1.6}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ),
          )}

      {style === "line" && days[lastIndex]?.value !== undefined && (
        <circle
          cx={lastIndex * step + step / 2}
          cy={y(days[lastIndex].value as number)}
          r={2.6}
          fill={v("accent")}
        />
      )}

      {goal && values.length > 0 && goal.target > 0 && goal.target <= max && (
        <line
          x1={0}
          x2={W}
          y1={y(goal.target)}
          y2={y(goal.target)}
          stroke={v("ink-3")}
          strokeWidth={1}
          strokeDasharray="2 3"
        />
      )}
    </svg>
  );
}

function barFill(value: number, goal: MetricGoal | undefined, isToday: boolean): string {
  if (goal && !meetsGoal(value, goal)) return goal.direction === "lower" ? v("over") : v("ramp-1");
  return isToday ? v("accent") : v("ramp-3");
}

/** Runs of consecutive known days; a gap breaks the line. */
function linePaths(days: DayValue[], y: (value: number) => number, step: number): [number, number][][] {
  const runs: [number, number][][] = [];
  let run: [number, number][] = [];
  days.forEach((d, i) => {
    if (d.value === undefined) {
      if (run.length) runs.push(run);
      run = [];
    } else {
      run.push([i * step + step / 2, y(d.value)]);
    }
  });
  if (run.length) runs.push(run);
  return runs;
}
