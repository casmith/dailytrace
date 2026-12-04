"use client";

import React from "react";
import Box from "@mui/material/Box";
import { MetricCard } from "@/components/MetricCard";
import { DateKey } from "@/lib/date";
import { CARD_METRICS, MetricDefinition } from "@/lib/metrics";
import { v } from "@/theme/tokens";

/** One band per metric below the drinks check-in. Each card loads its own series. */
export function MetricCards({
  todayKey,
  metrics = CARD_METRICS,
}: {
  todayKey: DateKey;
  metrics?: MetricDefinition[];
}) {
  if (metrics.length === 0) return null;
  return (
    <Box
      sx={{
        borderTop: `1px solid ${v("line-soft")}`,
        "& > section:last-of-type": { borderBottom: "none" },
      }}
    >
      {metrics.map((metric) => (
        <MetricCard key={metric.key} metric={metric} todayKey={todayKey} />
      ))}
    </Box>
  );
}
