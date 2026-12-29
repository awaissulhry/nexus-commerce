/**
 * HOW LONG THE MAKING TAKES, for the day the material has to be here. A garment is not made on the day it leaves: a basket goes from department to
 * department and is taken up again on the next working day, so its way takes at least one working day for each department from Cutting on. A step
 * outside takes the days its workshop needs. No minutes and no people: a small order is not quicker than its way, and a large one has its plan. Pure.
 */

/** The fixed number of the cutting department: what comes before it (the pattern) needs no material. */
const CUTTING = 2

export interface WayStep {
  readonly seq: number
  /** The department that does it; null: none is known. */
  readonly department: number | null
  /** Done outside: the days it is away; null: done here. */
  readonly outsideDays: number | null
}

/** Working days at the plant, and days away; steps of one department after another are one day. */
export function wayDays(steps: readonly WayStep[]): { readonly work: number; readonly outside: number } {
  let work = 0
  let outside = 0
  let last: number | null = null
  for (const step of [...steps].sort((a, b) => a.seq - b.seq)) {
    if (step.outsideDays !== null) {
      outside += Math.max(0, step.outsideDays)
      last = null
      continue
    }
    if (step.department === null || step.department < CUTTING || step.department === last) continue
    work += 1
    last = step.department
  }
  return { work, outside }
}
