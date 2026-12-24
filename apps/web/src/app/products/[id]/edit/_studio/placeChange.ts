/**
 * Changing the place on screen (channel, market, account, listing, language, page) while an edit is not stored yet.
 *
 * The studio unmounts the sheet when the place changes, so an editor may hold the change (`registerScopeChangeGuard`).
 * Until 2026-12-24 a held change did nothing at all: with one refused cell, a click on "Amazon" or "Matrix" was dead,
 * without a word. Now the edits still on their way are sent first and the change follows by itself; what cannot be
 * stored is said, with the way out.
 */
import type { StudioSaveState } from './types'

/** A guard's answer: `true` = the place may change; `false` or its own words = it is held. */
export type PlaceGuard = () => boolean | string
export interface PlaceGuardOptions {
  /** `false`: the editor is not in the record panel, so closing the panel loses nothing of it. Default `true`. */
  holdsRecord?: boolean
}
export interface RegisteredPlaceGuard { guard: PlaceGuard; holdsRecord: boolean }

export const PLACE_WORDS = {
  /** Said when the save takes longer than a moment. */
  waiting: 'Saving your change first. Then the page opens.',
  open: 'A cell is still open. Press Enter to save it or Esc to leave it, then choose again.',
  saving: 'Nexus is still saving. Wait a moment, then choose again.',
  unknown: 'Nexus does not know yet if your last change was saved. Wait a moment, then choose again.',
  refused: 'Some changes are not saved, so this page stays open. Correct the red cells or press “Try again” under the sheet. To leave them out, choose ⋯ → Reload.',
  editor: 'Save or cancel your open change first, then choose again.',
} as const

/** Every guard lets the place change. `record` asks only the guards that the record panel can lose. */
export function placeIsFree(guards: Iterable<RegisteredPlaceGuard>, record = false): boolean {
  return [...guards].every(entry => (record && !entry.holdsRecord) || entry.guard() === true)
}

/** Why the place is held: the guard's own words, or the save state's. */
export function placeHeldReason(guards: Iterable<RegisteredPlaceGuard>, state: StudioSaveState, record = false): string {
  for (const entry of guards) {
    if (record && !entry.holdsRecord) continue
    const answer = entry.guard()
    if (typeof answer === 'string') return answer
  }
  return state.kind === 'error' ? PLACE_WORDS.refused : state.kind === 'saving' ? PLACE_WORDS.saving : PLACE_WORDS.editor
}

export interface PlaceChange {
  isFree(): boolean
  /** Send what is still on its way and wait for its answer. */
  settle(): Promise<unknown>
  reason(): string
  /** A later choice replaces this one. */
  isLatest(): boolean
  go(): void
  say(message: string, tone: 'info' | 'warning'): void
  /** How long it waits in silence. */
  patienceMs?: number
}

/** The place is held now: store what can be stored, then change it — or say why it stays. */
export async function changePlaceWhenSaved(change: PlaceChange): Promise<void> {
  const timer = setTimeout(() => { if (change.isLatest()) change.say(PLACE_WORDS.waiting, 'info') }, change.patienceMs ?? 700)
  try { await change.settle() }
  catch { /* the held reason below says what is left */ }
  finally { clearTimeout(timer) }
  if (!change.isLatest()) return
  if (change.isFree()) change.go()
  else change.say(change.reason(), 'warning')
}
