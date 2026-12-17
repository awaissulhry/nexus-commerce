import type { Translate } from '../../../lib/i18n/messages'
import type { OverrideWarning } from '../../../lib/window-shell/override'
import { anywayWarningsOf } from '../../tasks/shared/anyway'
import type { TaskProblem } from '../../tasks/shared/task-api'
import { GIVE_WARNINGS } from '../give'

/**
 * S5 N25 — the warnings a Start for, a Done for or a take back may be passed with, in the floor's words: the give's own (the skill, the
 * basket or the person of another team), and the person's other work, said about THEM ("They work on another basket: it is paused
 * first."). null: no window (a hard stop, or a code the floor has no words for): the refusal is said.
 */
/** The person works on another basket (the terminal's own code for a START while another runs). */
export const OTHER_RUNNING = 'OTHER_RUNNING'
export const PERSON_WARNINGS: readonly string[] = [...GIVE_WARNINGS, OTHER_RUNNING]

export const personWarningsOf = (problem: TaskProblem, tb: Translate, th: Translate): OverrideWarning[] | null =>
  anywayWarningsOf(problem, (code) => (code === OTHER_RUNNING ? th(`anyway.${code}`) : GIVE_WARNINGS.includes(code) ? tb(`anyway.${code}`) : null))
