import type { TileKey } from '../model'

/**
 * owb-fl8 step 4 — the Me page's rules, without React or the network (design § 5zf B "Me"; P/floor.js floorMe): my team and its
 * leader, what I can do, My day (today's, behind the PIN), the language (the frame's), Large words, Sound, Tell the
 * office (an idea · something is wrong · thank you; with or without my name; voice or words), Change person, My record (one tick
 * on this phone, two at the office: today's queue). owr-s5-16: no strip "Saved on this phone" of its own (the prototype's Me has none:
 * the frame's offline banner says it). Pure, so the tests hold them.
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

/**
 * owb-fl-lm6 row 14 (lead settle): the phone's own jobs Me shows as tiles. My day is the page's own tiles; Clock in & out is not on the
 * phone's Me (the prototype has none; a tablet keeps it on its Home).
 * owb-fl-safety (walk fix, the Owner's "Put them back now" 2026-11-29; WALK.md 11-29 SAFETY; B-W2b-137 "Report an incident must never
 * fall off", D.Lgs. 81/2008): Report an incident and Call for help stood on the phone's Me; now the red Help of every page holds both.
 * owr-s5-6 (F7; Tilde's Me in the prototype has no Line view): the team leader's Line view tile leaves the phone's Me — its one phone job, the
 * handover note, is the window on the leader's home now (F3); on a phone the Line view itself has no line (a phone sits at no line). The
 * tablet keeps the Line view (its landing). My work is a station's queue: a phone sits at no station, so it has no such door.
 */
const NOT_ON_ME: readonly TileKey[] = ['myday', 'clock', 'lineview', 'mywork']
/**
 * The doors the red Help took over, on every device: it stands on every page, so Call for help and Report an incident are nearer than a tile
 * here ("Someone is hurt" is its first row). The machine page stays only as the technician's own list of jobs.
 */
const BEHIND_HELP: readonly TileKey[] = ['help', 'incident']
export const behindHelp = (key: TileKey, permissions: readonly string[]): boolean => BEHIND_HELP.includes(key) || (key === 'machine' && !permissions.includes('plant.jobs.work'))
export const meJobsOf = (keys: readonly TileKey[], permissions: readonly string[] = []): TileKey[] => keys.filter((key) => !NOT_ON_ME.includes(key) && !behindHelp(key, permissions))

// ---- owb-fl-lm8 (look row 14; P/floor.js floorMe `day`): My day's three tiles ------------------------------------------------------

export const DAY_TILES = ['started', 'done', 'problems'] as const
export type DayTile = (typeof DAY_TILES)[number]

/** The tone of a tile with something in it (P/floor.js floorMe: cyan · emerald · red); a zero is slate. */
export const DAY_TONE: Readonly<Record<DayTile, 'cyan' | 'emerald' | 'red'>> = { started: 'cyan', done: 'emerald', problems: 'red' }

/** A tile's tone now: its own with a number above zero, else slate (no number known: slate). */
export const dayToneOf = (tile: DayTile, count: number | null): 'cyan' | 'emerald' | 'red' | 'slate' => (count !== null && count > 0 ? DAY_TONE[tile] : 'slate')

// ---- owr-s5-19 step 5 (look row F7): the leader chip ---------------------------------------------------------------------------

/**
 * The name "Team leader: <name>" on Me says, or null (P/floor.js floorMe `lead = T && T.lead && T.lead !== UI.person ? tPerson(T.lead)
 * : null`): never the reader herself — a team leader whose team's leader is she has no such chip (her card says "Team leader" already).
 * owr-s5-20 step 8 (look F7): by identity — the profile's `self` (the server compares the employee) — never by role and name, so a
 * namesake leader still shows and the reader herself never does.
 */
export function leaderShownOf(me: { readonly profile: { readonly leader: { readonly name: string | null; readonly self?: boolean } | null } | null }): string | null {
  const leader = me.profile?.leader ?? null
  if (!leader?.name || leader.self === true) return null
  return leader.name
}
