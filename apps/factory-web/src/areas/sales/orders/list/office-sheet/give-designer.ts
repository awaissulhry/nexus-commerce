import type { ApiClient } from '../../../../../lib/api/client'
import type { Translate } from '../../../../../lib/i18n/messages'
import { DESIGNER_ORDERS_MAX, giveToDesigner, listDesigners, type DesignerPerson, type SheetRowRead } from './api'

/**
 * owr-s2-38 step 2 (look round 6 W-14c; prototype sheet.js:152 `bulkDesign` → app.js:214 toast "n given to the designer."): the design
 * gives at once, no window. The S2 lead's call: with exactly ONE designer in the company (`GET /sales/orders/designer/people`, owr-s2-24)
 * the orders go to that person at once and the sheet says what happened in ONE line; with several the pick window stays (kept beside the
 * design, why: several designers need a pick); with none, the line says so. The give is today's command (`POST /sales/orders/designer`,
 * the server's ONE people writer): no new write path.
 */
export type DesignerStep = { readonly kind: 'give'; readonly person: DesignerPerson } | { readonly kind: 'pick' } | { readonly kind: 'none' }

/** ONE designer: give at once; several: the pick window; none: say so. */
export function designerStepOf(people: readonly DesignerPerson[]): DesignerStep {
  const only = people.length === 1 ? people[0] : undefined
  if (only) return { kind: 'give', person: only }
  return people.length === 0 ? { kind: 'none' } : { kind: 'pick' }
}

/** The receipt line of a give (the window's and the at-once give's ONE wording): "<name> is on n orders now · n skipped". */
export function designerReceiptOf(t: Translate, added: number, name: string, skipped: number): string {
  return [t('office.designer.done', { count: added, name }), ...(skipped > 0 ? [t('office.designer.skipped', { count: skipped })] : [])].join(' · ')
}

/** What the act did: the pick window opens, or ONE line is said (`gave`: something was written, the sheet reads again). */
export type DesignerRun = { readonly kind: 'pick' } | { readonly kind: 'said'; readonly tone: 'success' | 'warning'; readonly words: string; readonly gave: boolean }

/**
 * The act over the plan's orders (`designerPlanOf`: `rows` go, `skipped` were left out): nothing to give or too many → said, nothing
 * read; else the designers are read and the step decides. `refusal` words a refused read or give (the sheet's own refusal words).
 */
export async function runGiveDesigner(api: ApiClient, rows: readonly Pick<SheetRowRead, 'id'>[], skipped: number, t: Translate, refusal: (error: unknown) => string): Promise<DesignerRun> {
  if (rows.length === 0) return { kind: 'said', tone: 'warning', words: t('office.designer.none'), gave: false }
  if (rows.length > DESIGNER_ORDERS_MAX) return { kind: 'said', tone: 'warning', words: t('office.designer.tooMany', { max: DESIGNER_ORDERS_MAX }), gave: false }
  let people: DesignerPerson[]
  try {
    people = await listDesigners(api)
  } catch (error) {
    return { kind: 'said', tone: 'warning', words: refusal(error), gave: false }
  }
  const step = designerStepOf(people)
  if (step.kind === 'pick') return step
  if (step.kind === 'none') return { kind: 'said', tone: 'warning', words: t('office.designer.noDesigners'), gave: false }
  try {
    const answer = await giveToDesigner(api, { orderIds: rows.map((row) => row.id), userId: step.person.id })
    return { kind: 'said', tone: answer.added > 0 ? 'success' : 'warning', words: designerReceiptOf(t, answer.added, step.person.name, skipped), gave: true }
  } catch (error) {
    return { kind: 'said', tone: 'warning', words: refusal(error), gave: false }
  }
}
