import { fetchSeries, mapSeries } from "./api";

describe("mapSeries", () => {
  it("maps rows to entries, newest first", () => {
    expect(
      mapSeries([
        { time: "2025-09-07T05:00:00.000Z", value: 1 },
        { time: "2025-09-09T05:00:00.000Z", value: "3" },
        { time: "2025-09-08T05:00:00.000Z", value: 2 },
      ]),
    ).toEqual([
      { date: "2025-09-09", value: 3 },
      { date: "2025-09-08", value: 2 },
      { date: "2025-09-07", value: 1 },
    ]);
  });

  it("handles an empty series", () => {
    expect(mapSeries([])).toEqual([]);
  });
});

describe("mapSeries clamping", () => {
  it("clamps negative days at zero and drops junk values", () => {
    expect(
      mapSeries([
        { time: "2025-09-07T05:00:00.000Z", value: "-2" },
        { time: "2025-09-08T05:00:00.000Z", value: "abc" },
      ]),
    ).toEqual([{ date: "2025-09-07", value: 0 }]);
  });
});

describe("fetchSeries", () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it("requests the given metric with an optional range", async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => [] });
    global.fetch = fetchMock as unknown as typeof fetch;

    await fetchSeries("tasks.completed", { from: "2025-09-01" });
    await fetchSeries();

    expect(fetchMock.mock.calls[0][0]).toMatch(/\/metrics\/tasks\.completed\/series\?from=2025-09-01$/);
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/metrics\/alcoholic_drinks\/series$/);
  });
});
