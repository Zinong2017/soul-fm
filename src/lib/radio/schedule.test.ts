import { describe, expect, it } from "vitest";
import { getProgramForHour } from "./schedule";

describe("getProgramForHour", () => {
  it.each([
    [6, "morning"],
    [8, "commute"],
    [11, "daytime"],
    [22, "late-night"],
  ] as const)(
    "selects the expected program at boundary hour %i (%s)",
    (hour, expectedProgramId) => {
      expect(getProgramForHour(hour).id).toBe(expectedProgramId);
    },
  );

  it.each([
    [7, "morning"],
    [9, "commute"],
    [14, "daytime"],
    [23, "late-night"],
    [2, "late-night"],
  ] as const)("selects the expected program for hour %i (%s)", (hour, expectedProgramId) => {
    expect(getProgramForHour(hour).id).toBe(expectedProgramId);
  });

  it.each([
    [-1, "late-night"],
    [25, "late-night"],
  ] as const)("normalizes hour %i modulo 24", (hour, expectedProgramId) => {
    expect(getProgramForHour(hour).id).toBe(expectedProgramId);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "rejects non-finite hour %s",
    (hour) => {
      expect(() => getProgramForHour(hour)).toThrowError(
        new RangeError("Hour must be a finite number"),
      );
    },
  );
});
