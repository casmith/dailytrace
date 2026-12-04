import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MetricCards } from "./MetricCards";
import { CARD_METRICS } from "@/lib/metrics";

const TODAY = "2025-09-24";

function mockFetch(byKey: Record<string, unknown[]>) {
  const fn = jest.fn(async (url: string) => {
    const key = decodeURIComponent(url.match(/\/metrics\/([^/]+)\/series/)![1]);
    return { ok: true, json: async () => byKey[key] ?? [] };
  });
  global.fetch = fn as unknown as typeof fetch;
  return fn;
}

describe("MetricCards", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it("renders an empty state for every metric with one request each", async () => {
    const fetchMock = mockFetch({});
    render(<MetricCards todayKey={TODAY} />);

    await waitFor(() => expect(screen.getAllByText("No data yet")).toHaveLength(CARD_METRICS.length));
    for (const metric of CARD_METRICS) expect(screen.getByText(metric.label)).toBeInTheDocument();

    // Give any accidental refetch loop a chance to show itself.
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchMock).toHaveBeenCalledTimes(CARD_METRICS.length);
    expect(new Set(fetchMock.mock.calls.map(([url]) => url)).size).toBe(CARD_METRICS.length);
  });

  it("shows today's count, the trend and the streak", async () => {
    mockFetch({
      "tasks.completed": [
        { time: "2025-09-24T05:00:00.000Z", value: "4" },
        { time: "2025-09-23T05:00:00.000Z", value: "3" },
        { time: "2025-09-16T05:00:00.000Z", value: "2" },
      ],
    });
    const completed = CARD_METRICS.filter((m) => m.key === "tasks.completed");
    render(<MetricCards todayKey={TODAY} metrics={completed} />);

    expect(await screen.findByText("tasks today")).toBeInTheDocument();
    expect(screen.getByText("4")).toBeInTheDocument();
    expect(screen.getByText("▲ 5")).toBeInTheDocument(); // 7 vs 2
    expect(screen.getByText(/streak/)).toBeInTheDocument();
  });

  it("offers a retry when the request fails", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 500 }) as unknown as typeof fetch;
    render(<MetricCards todayKey={TODAY} metrics={CARD_METRICS.slice(0, 1)} />);
    expect(await screen.findByText("Retry")).toBeInTheDocument();
  });
});
