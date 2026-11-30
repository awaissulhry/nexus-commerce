import type { TileKey } from '../model'
import type { QueueItem } from '../queue/model'

/**
 * owb-fl8 step 4 — the Me page's rules, without React or the network (design § 5zf B "Me"; P/floor.js floorMe): my team and its
 * leader, what I can do, My day (today's, behind the PIN), the language (the frame's), Large words, Sound, Tell the
 * office (an idea · something is wrong · thank you; with or without my name; voice or words), Change person, My record (one tick
 * on this phone, two at the office: today's queue) and the strip "Saved on this phone". Pure, so the tests hold them.
 *
 * Walls: a suggestion without the name carries `withName: false` and nothing that names the worker; it goes ONLY online (server B:
 * the sync ledger keeps the worker and the device, so the queue refuses it, ANON_ONLINE). A named one may wait on the phone.
 */

export const SUGGESTION_KINDS = ['IDEA', 'WRONG', 'THANKS'] as const
export type SuggestionKind = (typeof SUGGESTION_KINDS)[number]

export const SUGGESTION_MAX = 500

export interface SuggestionDraft {
  readonly kind: SuggestionKind | null
  readonly words: string
  /** A voice note recorded and not sent yet (in this page's memory only). */
  readonly voice: { readonly blob: Blob; readonly seconds: number } | null
}

export const NEW_SUGGESTION: SuggestionDraft = Object.freeze({ kind: null, words: '', voice: null })

export type SuggestionHeld = 'kind' | 'empty' | 'voiceOffline' | 'anonOffline' | null

/**
 * Why "Send" cannot go now: no kind yet; an idea or a wrong thing says what (words or voice; a thank you may go alone); a voice note
 * needs the network; a message without the name goes only online.
 */
export function suggestionHeld(draft: SuggestionDraft, online: boolean, withName: boolean): SuggestionHeld {
  if (!draft.kind) return 'kind'
  if (draft.kind !== 'THANKS' && draft.words.trim() === '' && !draft.voice) return 'empty'
  if (!online && draft.voice) return 'voiceOffline'
  if (!online && !withName) return 'anonOffline'
  return null
}

/** What goes to the office: the kind, the words, the voice note's file, and whether the name goes with it. Never a worker id. */
export function suggestionPayload(draft: SuggestionDraft, withName: boolean, voiceFileId: string | null): Record<string, unknown> {
  const words = draft.words.trim().slice(0, SUGGESTION_MAX)
  return { kind: draft.kind, ...(words ? { words } : {}), ...(voiceFileId ? { voiceFileId } : {}), withName }
}

/** A suggestion may wait on the phone only with the name (the queue keeps who and which phone). */
export const mayQueueSuggestion = (withName: boolean): boolean => withName

// ---- the page --------------------------------------------------------------------------------------------------------------

/** The person's place on the floor, by today's right: a team leader holds `floor.lead`. */
export const roleOf = (permissions: readonly string[]): 'LEADER' | 'WORKER' => (permissions.includes('floor.lead') ? 'LEADER' : 'WORKER')

/** "Saved on this phone": this person's actions not yet recorded by the office (waiting, or refused and to be sent again). */
export function savedHere(items: readonly Pick<QueueItem, 'state' | 'workerId' | 'refusal'>[], workerId: string | null): number {
  if (!workerId) return 0
  return items.filter((item) => item.workerId === workerId && (item.state === 'waiting' || (item.state === 'refused' && item.refusal !== null && !item.refusal.final))).length
}

/** owb-fl-lm1: this person's actions on this phone's record (the queue's page: waiting, refused, recorded), never a discarded one. */
export function onRecord(items: readonly Pick<QueueItem, 'state' | 'workerId'>[], workerId: string | null): number {
  if (!workerId) return 0
  return items.filter((item) => item.workerId === workerId && item.state !== 'discarded').length
}

/** The net strip stands when the network is gone or something waits; else the page stays short. */
export const netStripShown = (online: boolean, waiting: number): boolean => !online || waiting > 0

/**
 * owb-fl-lm6 row 14 (lead settle): the phone's own jobs Me shows as tiles. My day is the page's own tiles; Clock in & out is not on the
 * phone's Me (the prototype has none; a tablet keeps it on its Home).
 * owb-fl-safety (walk fix, the Owner's "Put them back now" 2026-11-29; WALK.md 11-29 SAFETY; B-W2b-137 "Report an incident must never
 * fall off", D.Lgs. 81/2008): Report an incident and Call for help stand on the phone's Me — safety beats the exact-replica rule.
 * owr-s5-6 (F7; Tilde's Me in the prototype has no Line view): the team leader's Line view tile leaves the phone's Me — its one phone job, the
 * handover note, is the window on the leader's home now (F3); on a phone the Line view itself has no line (a phone sits at no line). The
 * tablet keeps the Line view (its landing). Call for help and Report an incident stay (the safety walk fix #2257).
 */
const NOT_ON_ME: readonly TileKey[] = ['myday', 'clock', 'lineview']
export const meJobsOf = (keys: readonly TileKey[]): TileKey[] => keys.filter((key) => !NOT_ON_ME.includes(key))

// ---- owb-fl-lm8 (look row 14; P/floor.js floorMe `day`): My day's three tiles ------------------------------------------------------

export const DAY_TILES = ['started', 'done', 'problems'] as const
export type DayTile = (typeof DAY_TILES)[number]

/** The tone of a tile with something in it (P/floor.js floorMe: cyan · emerald · red); a zero is slate. */
export const DAY_TONE: Readonly<Record<DayTile, 'cyan' | 'emerald' | 'red'>> = { started: 'cyan', done: 'emerald', problems: 'red' }

/** A tile's tone now: its own with a number above zero, else slate (no number known: slate). */
export const dayToneOf = (tile: DayTile, count: number | null): 'cyan' | 'emerald' | 'red' | 'slate' => (count !== null && count > 0 ? DAY_TONE[tile] : 'slate')
