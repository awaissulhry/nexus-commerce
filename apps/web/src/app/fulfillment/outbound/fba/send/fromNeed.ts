/**
 * Outbound › FBA — "Send 36 units" (Easy Send slice 6): one press makes the draft from what Amazon needs now
 * (POST /api/fba/inbound/drafts/from-need) and opens it. Pure and tested; the press is `SendNeedButton.tsx`.
 *
 * The number on the button is what the window then shows. When it is not (the stock moved, a SKU cannot go, the open draft
 * held more), the window says why: the note waits here for the draft it belongs to (`takeNeedNote`).
 */
import type { FbaDraftFromNeedAnswer } from '@nexus/shared/fba-send'

import { dayText } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { errorSentence } from '@/app/products/[id]/edit/_studio/matrix/fba/sendToFba'
import { writeOutcome } from '../fbaShipments'

const LEFT_OUT_SHOWN = 5
const plural = (n: number, one: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : `${one}s`}`

export interface NeedNote {
  title: string
  lines: string[]
}

/** What the window says about a draft made by the button; `shown` = the number the button named (null = none). */
export function needNote(answer: FbaDraftFromNeedAnswer, shown: number | null): NeedNote | null {
  const added = answer.lines.filter((l) => l.added).reduce((n, l) => n + l.units, 0)
  const before = answer.lines.filter((l) => !l.added)
  const beforeUnits = before.reduce((n, l) => n + l.units, 0)
  let title: string | null = null
  const lines: string[] = []
  if (shown !== null && shown !== answer.units) {
    if (shown === added) {
      title = `${plural(added, 'unit')} added to the open draft`
      lines.push(`It already had ${plural(beforeUnits, 'unit')} of ${plural(before.length, 'SKU')}.`)
    } else {
      title = `The send opened with ${plural(answer.units, 'unit')}, not ${shown.toLocaleString('en-GB')}`
      lines.push(before.length ? `The open draft already had ${plural(beforeUnits, 'unit')} of ${plural(before.length, 'SKU')}.` : 'The stock or the need changed since the page was read.')
    }
  }
  if (answer.leftOut.length) {
    title ??= `${plural(answer.leftOut.length, 'SKU')} ${answer.leftOut.length === 1 ? 'stays' : 'stay'} out of this send`
    lines.push(...answer.leftOut.slice(0, LEFT_OUT_SHOWN).map((l) => l.words))
    if (answer.leftOut.length > LEFT_OUT_SHOWN) lines.push(`and ${plural(answer.leftOut.length - LEFT_OUT_SHOWN, 'more SKU')}`)
  }
  if (answer.readyDayMoved) {
    title ??= 'The ready day moved'
    lines.push(`The ready day had passed: it is now ${dayText(answer.readyDayMoved.to)}, not ${dayText(answer.readyDayMoved.from)}.`)
  }
  return title ? { title, lines } : null
}

const NOTES = new Map<string, NeedNote>()
/** Keeps the note of the draft this press opens; a press with nothing to say clears the older one. */
export function rememberNeed(answer: FbaDraftFromNeedAnswer, shown: number | null): void {
  if (!answer.planId) return
  const note = needNote(answer, shown)
  if (note) NOTES.set(answer.planId, note)
  else NOTES.delete(answer.planId)
}
/** The note for this draft, once: the window that opens after the press shows it. */
export function takeNeedNote(planId: string): NeedNote | null {
  const note = NOTES.get(planId) ?? null
  NOTES.delete(planId)
  return note
}

/** `answer` beside `ok: false` = the server answered, but no draft was made. */
export type NeedRead = { ok: true; answer: FbaDraftFromNeedAnswer & { planId: string } } | { ok: false; words: string; answer?: FbaDraftFromNeedAnswer }

export function readNeedAnswer(status: number, body: unknown): NeedRead {
  const outcome = writeOutcome(status, body)
  if (outcome === 'unknown') return { ok: false, words: 'No clear answer from Nexus. Press again: it cannot make a second draft.' }
  if (outcome === 'refused') return { ok: false, words: errorSentence(body, status, 'No draft was made') }
  const answer = body as FbaDraftFromNeedAnswer
  if (!answer.planId) return { ok: false, words: answer.message ?? 'No draft was made.', answer }
  return { ok: true, answer: { ...answer, planId: answer.planId } }
}

/**
 * The button for SKUs that need units, beside the open drafts of the same market. A SKU that is in the draft already is
 * never changed by the press; the others are added. So the window opens with the draft's units, plus these when none of
 * them is in it; with some in and some not, no number is promised.
 */
export function needPress(low: { units: number; productIds: readonly string[] }, drafts: ReadonlyArray<{ units: number; lines: ReadonlyArray<{ productId: string }> }>): { label: string; shown: number | null } {
  if (drafts.length === 0) return { label: `Send ${plural(low.units, 'unit')}`, shown: low.units }
  if (drafts.length > 1) return { label: 'Continue the draft', shown: null }
  const has = new Set(drafts[0].lines.map((l) => l.productId))
  const inIt = low.productIds.filter((id) => has.has(id)).length
  const shown = inIt === low.productIds.length ? drafts[0].units : inIt === 0 ? drafts[0].units + low.units : null
  return shown === null ? { label: 'Continue the draft', shown } : { label: `Continue · ${plural(shown, 'unit')}`, shown }
}
