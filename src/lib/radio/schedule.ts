import { DEFAULT_SETTINGS } from "./defaults";
import type { ProgramSlot } from "./types";

export function getProgramForHour(hour: number): ProgramSlot {
  if (!Number.isFinite(hour)) {
    throw new RangeError("Hour must be a finite number");
  }

  const normalizedHour = ((hour % 24) + 24) % 24;
  const program = DEFAULT_SETTINGS.schedule.find(({ startHour, endHour }) => {
    if (startHour < endHour) {
      return normalizedHour >= startHour && normalizedHour < endHour;
    }

    return normalizedHour >= startHour || normalizedHour < endHour;
  });

  if (!program) {
    throw new Error(`No radio program configured for hour ${normalizedHour}`);
  }

  return program;
}
