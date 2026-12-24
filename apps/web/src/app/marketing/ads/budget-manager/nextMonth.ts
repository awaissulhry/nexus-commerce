/**
 * The "Next month budget" save. A new plan starts with the Auto Pacing and Stop Over Spend of the month on screen — the
 * API reads them there (`switchesFromMonth`) — and a plan that exists keeps its own. The answer says how it stands, and
 * the toast repeats that instead of a bare "saved". Pure: `nextMonth.vitest.test.ts`.
 */

/** The part of the saved plan the toast reads. */
export interface NextMonthPlan { autoPacing?: boolean; stopOverSpend?: boolean }

const word = (on: boolean) => (on ? 'on' : 'off')

export function nextMonthSaved(plan: NextMonthPlan): string {
  if (typeof plan.autoPacing !== 'boolean' || typeof plan.stopOverSpend !== 'boolean') return 'Next month budget saved.'
  return `Next month budget saved. Auto Pacing ${word(plan.autoPacing)}, Stop Over Spend ${word(plan.stopOverSpend)}.`
}
