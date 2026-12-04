import { SessionExpiredError, fetchSeries, mapSeries, navigation, recordDailyTotal } from "./api";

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

describe("session expiry", () => {
  const realFetch = global.fetch;
  const realReload = navigation.reload;
  let reload: jest.Mock;

  beforeEach(() => {
    sessionStorage.clear();
    reload = jest.fn();
    navigation.reload = reload;
  });
  afterEach(() => {
    global.fetch = realFetch;
    navigation.reload = realReload;
  });

  const respond = (res: Partial<Response>) => {
    const fetchMock = jest.fn().mockResolvedValue(res);
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  };

  it("doesn't follow redirects, so a login redirect is visible", async () => {
    const fetchMock = respond({ ok: true, type: "basic", status: 200, json: async () => [] });
    await fetchSeries();
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
  });

  it("reloads into login when the outpost redirects", async () => {
    respond({ ok: false, type: "opaqueredirect", status: 0 });
    await expect(fetchSeries()).rejects.toBeInstanceOf(SessionExpiredError);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("treats 401 the same way, for writes too", async () => {
    respond({ ok: false, type: "basic", status: 401 });
    await expect(recordDailyTotal("2025-09-01", 2)).rejects.toBeInstanceOf(SessionExpiredError);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("doesn't reload again straight after a reload", async () => {
    respond({ ok: false, type: "opaqueredirect", status: 0 });
    await expect(fetchSeries()).rejects.toBeInstanceOf(SessionExpiredError);
    await expect(fetchSeries()).rejects.toBeInstanceOf(SessionExpiredError);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("leaves ordinary errors alone", async () => {
    respond({ ok: false, type: "basic", status: 500 });
    await expect(fetchSeries()).rejects.toThrow("Series request failed (500)");
    expect(reload).not.toHaveBeenCalled();
  });
});
