// Points are how a loyalty card grows: every visit is worth a base ten points,
// and every started hour after the first adds one more. The rule lives here so
// the worker that awards the points and the desk that explains them cannot
// drift apart.

export const POINTS_PER_SESSION = 10
export const POINTS_PER_EXTRA_HOUR = 1

/** Points one visit of that many minutes is worth. */
export function sessionPoints(minutes: number): number {
  const played = Number.isFinite(minutes) ? Math.max(0, Math.floor(minutes)) : 0
  // A started extra hour counts: 61 minutes is already an hour over the first.
  const extraHours = played > 60 ? Math.ceil((played - 60) / 60) : 0
  return POINTS_PER_SESSION + extraHours * POINTS_PER_EXTRA_HOUR
}
