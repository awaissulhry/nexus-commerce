import type { FAULT_WORDS } from './tiles'

/**
 * Who puts right what the final check found ("Not good"): the department that does that work, by its fixed number (production/departments/
 * ready: 1 to 9 never change; a department a factory made itself starts at 10 and is only ever chosen by hand). A wrong logo goes to who
 * prints, not to who sewed last. No department of its own, or that one is not on the basket's way: the step right before the check, as
 * always. Whoever checks may choose another one. Pure.
 */
const MENDS: Readonly<Record<string, readonly number[]>> = Object.freeze({
  STITCH: [4],
  ZIPS: [4],
  LOGO: [3],
  COLOUR: [2],
  SIZE: [2, 1],
  DAMAGED: [],
})

export type FaultCode = (typeof FAULT_WORDS)[number]['code']

/** A step the basket passed before the check, with its department's number (null: a step of no department). */
export interface PassedStep {
  readonly departmentNumber: number | null
}

/** Of the steps passed (in the order of the way), the one that mends this fault; null: it passed none. */
export function mendStepOf<Step extends PassedStep>(passed: readonly Step[], fault: FaultCode): Step | null {
  for (const number of MENDS[fault] ?? []) {
    const step = passed.findLast((candidate) => candidate.departmentNumber === number)
    if (step) return step
  }
  return passed.at(-1) ?? null
}
