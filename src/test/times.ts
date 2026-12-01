/**
 * Reservation times for HTTP tests, relative to the real clock. They sit
 * whole days inside the default policy (start in the future, at most 90 days
 * ahead, at most 8 hours long), so they never depend on the exact moment the
 * suite runs. Exact boundaries are tested in the service tests with a fixed
 * clock instead.
 */
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

export interface Slot {
  startTime: string;
  endTime: string;
}

/** Midnight UTC, `days` days after today. */
function dayStart(days: number): number {
  const now = new Date();
  return (
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) +
    days * MS_PER_DAY
  );
}

/** An ISO instant `days` days ahead at `hour`:`minute` UTC. */
export function futureInstant(days: number, hour: number, minute = 0): string {
  return new Date(
    dayStart(days) + hour * MS_PER_HOUR + minute * 60_000,
  ).toISOString();
}

/** A slot `days` days ahead, from `startHour` UTC, lasting `minutes`. */
export function futureSlot(
  days: number,
  startHour: number,
  minutes = 60,
): Slot {
  const start = dayStart(days) + startHour * MS_PER_HOUR;
  return {
    startTime: new Date(start).toISOString(),
    endTime: new Date(start + minutes * 60_000).toISOString(),
  };
}
