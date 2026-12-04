import { METRICS } from "./metrics";
import {
  currentGoalStreak,
  currentStreak,
  dailyValues,
  dayValue,
  lastLoggedDate,
  longestGoalStreak,
  longestStreak,
  nextCheckinDate,
  summarize,
  summarizeMetric,
  toEntryMap,
  trendTone,
} from "./stats";

const CAP = 4;
const TODAY = "2025-09-24";

describe("nextCheckinDate", () => {
  it("is the day after the last check-in", () => {
    const map = toEntryMap([
      { date: "2025-09-22", value: 2 },
      { date: "2025-09-21", value: 0 },
    ]);
    expect(nextCheckinDate(map, TODAY)).toBe("2025-09-23");
  });

  it("ignores older gaps in the history", () => {
    // A week away in June is never offered up again.
    const map = toEntryMap([
      { date: "2025-06-01", value: 1 },
      { date: "2025-09-22", value: 2 },
    ]);
    expect(nextCheckinDate(map, TODAY)).toBe("2025-09-23");
  });

  it("never runs past today", () => {
    const map = toEntryMap([{ date: TODAY, value: 1 }]);
    expect(nextCheckinDate(map, TODAY)).toBe(TODAY);
  });

  it("is today for a first-time user", () => {
    expect(nextCheckinDate({}, TODAY)).toBe(TODAY);
  });

  it("walks forward one day per check-in", () => {
    let map = toEntryMap([{ date: "2025-09-20", value: 2 }]);
    expect(nextCheckinDate(map, TODAY)).toBe("2025-09-21");
    map = { ...map, "2025-09-21": 1 };
    expect(nextCheckinDate(map, TODAY)).toBe("2025-09-22");
  });
});

describe("lastLoggedDate", () => {
  it("ignores days after today", () => {
    const map = toEntryMap([
      { date: "2025-09-22", value: 1 },
      { date: "2025-09-30", value: 3 },
    ]);
    expect(lastLoggedDate(map, TODAY)).toBe("2025-09-22");
  });

  it("is null with no entries", () => {
    expect(lastLoggedDate({}, TODAY)).toBeNull();
  });
});

describe("streaks", () => {
  it("counts back from the last check-in while at or under the cap", () => {
    const map = toEntryMap([
      { date: "2025-09-22", value: 2 },
      { date: "2025-09-21", value: 0 },
      { date: "2025-09-20", value: 4 },
      { date: "2025-09-19", value: 6 },
    ]);
    expect(currentStreak(map, CAP, TODAY)).toBe(3);
  });

  it("breaks on a missing day", () => {
    const map = toEntryMap([
      { date: "2025-09-22", value: 1 },
      { date: "2025-09-20", value: 1 },
    ]);
    expect(currentStreak(map, CAP, TODAY)).toBe(1);
  });

  it("finds the longest run in the history", () => {
    const map = toEntryMap([
      { date: "2025-09-16", value: 0 },
      { date: "2025-09-17", value: 1 },
      { date: "2025-09-18", value: 2 },
      { date: "2025-09-19", value: 9 },
      { date: "2025-09-20", value: 0 },
      { date: "2025-09-21", value: 0 },
    ]);
    expect(longestStreak(map, CAP, TODAY)).toBe(3);
    expect(currentStreak(map, CAP, TODAY)).toBe(2);
  });

  it("is zero with no entries", () => {
    expect(currentStreak({}, CAP, TODAY)).toBe(0);
    expect(longestStreak({}, CAP, TODAY)).toBe(0);
  });
});

describe("summarize", () => {
  it("averages over logged days only, and counts dry and over-cap days", () => {
    const map = toEntryMap([
      { date: "2025-09-24", value: 0 },
      { date: "2025-09-23", value: 3 },
      { date: "2025-09-22", value: 6 },
      // 2025-09-21 missing
      { date: "2025-09-20", value: 1 },
    ]);
    const summary = summarize(map, CAP, TODAY);
    expect(summary.total7).toBe(10);
    expect(summary.average7).toBeCloseTo(2.5);
    expect(summary.dry30).toBe(1);
    expect(summary.over30).toBe(1);
  });

  it("reports no average when nothing is logged", () => {
    expect(summarize({}, CAP, TODAY).average7).toBeNull();
  });
});

describe("goal streaks per metric", () => {
  const higher = { goal: { target: 3, direction: "higher" as const }, emptyDay: "zero" as const };
  const lowerGap = { goal: { target: 0, direction: "lower" as const }, emptyDay: "gap" as const };

  it("match the drinks streak for the drinks rule", () => {
    const map = toEntryMap([
      { date: "2025-09-22", value: 2 },
      { date: "2025-09-21", value: 0 },
      { date: "2025-09-20", value: 4 },
      { date: "2025-09-19", value: 6 },
    ]);
    const rule = { goal: { target: CAP, direction: "lower" as const }, emptyDay: "gap" as const };
    expect(currentGoalStreak(map, rule, TODAY)).toBe(currentStreak(map, CAP, TODAY));
    expect(longestGoalStreak(map, rule, TODAY)).toBe(longestStreak(map, CAP, TODAY));
  });

  it("counts higher-is-better days, treating a quiet day as zero", () => {
    const map = toEntryMap([
      { date: "2025-09-23", value: 4 },
      { date: "2025-09-22", value: 3 },
      // 2025-09-21 had no completions at all
      { date: "2025-09-20", value: 5 },
    ]);
    // Today has nothing yet, which doesn't end the run: it's still in progress.
    expect(currentGoalStreak(map, higher, TODAY)).toBe(2);
    expect(currentGoalStreak({ ...map, [TODAY]: 3 }, higher, TODAY)).toBe(3);
    expect(longestGoalStreak(map, higher, TODAY)).toBe(2);
  });

  it("is zero when yesterday missed a higher goal", () => {
    const map = toEntryMap([
      { date: "2025-09-23", value: 1 },
      { date: "2025-09-22", value: 5 },
    ]);
    expect(currentGoalStreak(map, higher, TODAY)).toBe(0);
  });

  it("never counts zero-filled days before the history starts", () => {
    const lowerZero = { goal: { target: 2, direction: "lower" as const }, emptyDay: "zero" as const };
    const map = toEntryMap([{ date: "2025-09-22", value: 1 }]);
    // 22nd, 23rd (quiet = 0) and today (quiet = 0); nothing before the 22nd.
    expect(currentGoalStreak(map, lowerZero, TODAY)).toBe(3);
    expect(longestGoalStreak(map, lowerZero, TODAY)).toBe(3);
  });

  it("treats a snapshot streak as days meeting the goal, broken by a missing reading", () => {
    const map = toEntryMap([
      { date: "2025-09-24", value: 0 },
      { date: "2025-09-23", value: 0 },
      { date: "2025-09-22", value: 2 },
      { date: "2025-09-21", value: 0 },
      { date: "2025-09-20", value: 0 },
      // 2025-09-19 no reading
      { date: "2025-09-18", value: 0 },
    ]);
    expect(currentGoalStreak(map, lowerGap, TODAY)).toBe(2);
    expect(longestGoalStreak(map, lowerGap, TODAY)).toBe(2);
  });

  it("is zero with no data", () => {
    expect(currentGoalStreak({}, higher, TODAY)).toBe(0);
    expect(longestGoalStreak({}, higher, TODAY)).toBe(0);
  });
});

describe("dayValue", () => {
  it("fills quiet days with zero only for zero metrics, from the first day on", () => {
    const map = { "2025-09-20": 2 };
    expect(dayValue(map, "2025-09-21", "zero", "2025-09-20")).toBe(0);
    expect(dayValue(map, "2025-09-19", "zero", "2025-09-20")).toBeUndefined();
    expect(dayValue(map, "2025-09-21", "gap", "2025-09-20")).toBeUndefined();
    expect(dayValue(map, "2025-09-20", "gap", "2025-09-20")).toBe(2);
  });
});

describe("dailyValues", () => {
  it("returns the window oldest first, with gaps", () => {
    const map = { "2025-09-22": 1, "2025-09-24": 3 };
    expect(dailyValues(map, "gap", TODAY, 3)).toEqual([
      { date: "2025-09-22", value: 1 },
      { date: "2025-09-23", value: undefined },
      { date: "2025-09-24", value: 3 },
    ]);
    expect(dailyValues(map, "zero", TODAY, 4).map((d) => d.value)).toEqual([undefined, 1, 0, 3]);
  });
});

describe("summarizeMetric", () => {
  const completed = METRICS.find((m) => m.key === "tasks.completed")!;
  const overdue = METRICS.find((m) => m.key === "tasks.overdue")!;

  it("totals counts per period and compares with the period before", () => {
    const map = toEntryMap([
      { date: "2025-09-24", value: 2 },
      { date: "2025-09-23", value: 4 },
      { date: "2025-09-20", value: 3 },
      { date: "2025-09-15", value: 1 },
      { date: "2025-09-12", value: 5 },
    ]);
    const s = summarizeMetric(map, completed, TODAY);
    expect(s.today).toBe(2);
    expect(s.current).toBe(9); // 18th..24th
    expect(s.previous).toBe(6); // 11th..17th, quiet days count as zero
    expect(s.goalDays30).toBe(3); // the 12th, 20th and 23rd
    expect(s.streak).toBe(1); // today (2) is still short of 3, so the run starts yesterday
  });

  it("averages snapshots and leaves missing readings out", () => {
    const map = toEntryMap([
      { date: "2025-09-24", value: 1 },
      { date: "2025-09-22", value: 3 },
      { date: "2025-09-16", value: 4 },
    ]);
    const s = summarizeMetric(map, overdue, TODAY);
    expect(s.latest).toEqual({ date: TODAY, value: 1 });
    expect(s.current).toBe(2);
    expect(s.previous).toBe(4);
    expect(s.knownDays30).toBe(3);
    expect(s.zeroDays30).toBe(0);
    expect(s.streak).toBe(0);
  });

  it("finds an old latest reading for a stale snapshot", () => {
    const s = summarizeMetric({ "2025-09-01": 7 }, overdue, TODAY);
    expect(s.latest).toEqual({ date: "2025-09-01", value: 7 });
    expect(s.today).toBeUndefined();
    expect(s.current).toBeNull();
  });

  it("handles an empty series", () => {
    for (const metric of METRICS) {
      const s = summarizeMetric({}, metric, TODAY);
      expect(s.latest).toBeNull();
      expect(s.today).toBeUndefined();
      expect(s.current).toBeNull();
      expect(s.previous).toBeNull();
      expect(s.average).toBeNull();
      expect(s.streak).toBe(0);
      expect(s.best).toBe(0);
    }
  });
});

describe("trendTone", () => {
  const byKey = (key: string) => METRICS.find((m) => m.key === key)!;

  it("follows the goal's direction", () => {
    expect(trendTone(byKey("tasks.completed"), 2)).toBe("good");
    expect(trendTone(byKey("tasks.completed"), -2)).toBe("bad");
    expect(trendTone(byKey("tasks.overdue"), -1)).toBe("good");
    expect(trendTone(byKey("alcoholic_drinks"), 3)).toBe("bad");
  });

  it("is neutral without a goal or a change", () => {
    expect(trendTone(byKey("tasks.created"), 5)).toBe("neutral");
    expect(trendTone(byKey("tasks.completed"), 0)).toBe("neutral");
  });
});
