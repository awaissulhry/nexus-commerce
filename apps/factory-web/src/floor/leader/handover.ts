import { z } from 'zod'
import { HANDOVER_LIMITS, HANDOVER_TOPICS, type HandoverTopic } from '@nexus/factory-domain/production/dispatch/handover'
import { browserAddress } from '../../lib/api/browser-address' // owr-s5-23 step 6: a stored file's address as the browser opens it
import type { ApiClient } from '../../lib/api/client'
import type { TeamRow } from '../basket/api'
import { uploadTo } from '../basket/help/api'
import { onlineFirst, type KeepsActions } from '../queue/online-first'
import { floorRead, floorWrite, seg, type TaskOutcome } from '../tasks/shared/task-api'

/**
 * owr-s5-6 step 2 (F3; design P/fplus.js HAND_T, handCard, fplusModal 'fhand', fhandSave) — the team leader's handover WINDOW, without React:
 *   the 6 topics   Problems · Half done · Machines · Material · Quality · Other, each its own icon (today's HANDOVER_TOPICS, the same six)
 *   the words      one short line ("A few words"), at most HANDOVER_LIMITS.text letters
 *   the voice      one voice note (≤ 2 min), online only: an AUDIO file of the note (no schema change)
 *   Save           held until a topic or words (the note's own rule: "Pick a topic or write a few words"); the note is today's
 *                  POST /production/dispatch/handover on the TEAM's line (one note per line and shift: a second save in the shift edits it);
 *                  with no voice it may wait on this phone (the queue's andon.handover.write), with a voice it goes online, then the voice
 * Nobody's reading is stored: "Seen" stays on this phone (the home's seen marks).
 */

export const HAND_NS = 'floor-handover'
export const HANDOVER_WRITE = 'andon.handover.write'

/** The six topics in the design's order (HANDOVER_TOPICS is that order). */
export const HAND_TOPICS: readonly HandoverTopic[] = HANDOVER_TOPICS

/** Each topic's icon (P/fplus.js HAND_T: alert · hourglass · sliders · layers · shield · more); the view maps them to lucide. */
export type HandIcon = 'alert' | 'hourglass' | 'sliders' | 'layers' | 'shield' | 'more'
export const HAND_ICON: Readonly<Record<HandoverTopic, HandIcon>> = {
  PROBLEMS: 'alert',
  HALF_DONE_BUNDLES: 'hourglass',
  MACHINES: 'sliders',
  MATERIAL: 'layers',
  QUALITY: 'shield',
  OTHER: 'more',
}

/** The topics a read names, known ones only, in the design's order (the team read sends them as words). */
export const handTopicsOf = (topics: readonly string[]): HandoverTopic[] => HAND_TOPICS.filter((topic) => topics.includes(topic))

export interface HandDraft {
  readonly topics: readonly HandoverTopic[]
  readonly text: string
  /** The voice note taken and not sent yet (in this window's memory only), with its length in seconds. */
  readonly voice: { readonly blob: Blob; readonly seconds: number } | null
}

/**
 * What the window starts with, so nobody types what the app knows: the topics of what lies there (work begun and not finished, open
 * problems), or the note of this shift as it was saved, with its own words.
 */
export function handFrom(facts: HandFacts | null, saved: { readonly topics: readonly string[]; readonly text: string | null } | null, nothing = ''): HandDraft {
  const known: HandoverTopic[] = [...((facts?.problems.length ?? 0) > 0 ? (['PROBLEMS'] as const) : []), ...((facts?.half.length ?? 0) > 0 ? (['HALF_DONE_BUNDLES'] as const) : [])]
  // Nothing lies there: that is worth saying too, in words the leader sees and may change (`nothing`).
  return { topics: saved ? handTopicsOf([...saved.topics, ...known]) : known, text: saved?.text ?? (known.length === 0 && !saved ? nothing : ''), voice: null }
}

/** What the next leader finds, as the window lists it: from the team's own list, never typed. */
export interface HandFacts {
  readonly half: readonly TeamRow[]
  readonly problems: readonly { readonly key: string; readonly row: TeamRow | null; readonly words: string }[]
  readonly readAt: number
}

export const NEW_HAND: HandDraft = Object.freeze({ topics: [], text: '', voice: null })

/** A tile: on, or off again (P fhandTile). */
export const toggleHandTopic = (draft: HandDraft, topic: HandoverTopic): HandDraft => ({ ...draft, topics: draft.topics.includes(topic) ? draft.topics.filter((one) => one !== topic) : [...draft.topics, topic] })

export type HandHeld = 'empty' | 'long' | 'voiceOffline' | null

/** Why Save cannot go now: no topic and no words; too many letters; a voice note with no network. Null: it can. */
export function handHeld(draft: HandDraft, online: boolean): HandHeld {
  if (draft.topics.length === 0 && draft.text.trim() === '') return 'empty'
  if (draft.text.trim().length > HANDOVER_LIMITS.text) return 'long'
  if (draft.voice && !online) return 'voiceOffline'
  return null
}

/** The note as the line's route takes it: the team's line, the topics, the words (none: null). The shift is the server's. */
export function handPayload(lineId: string | null, draft: HandDraft): { readonly lineId?: string; readonly topics: readonly HandoverTopic[]; readonly text: string | null } {
  const text = draft.text.trim()
  // A team that has no line names none: the server knows the leader's team.
  return { ...(lineId ? { lineId } : {}), topics: [...draft.topics], text: text === '' ? null : text }
}

const noteAnswer = z.object({ note: z.object({ id: z.string() }), created: z.boolean() })
export type HandNoteAnswer = z.infer<typeof noteAnswer>

/** The note, online: its id names the voice. */
export function postHandoverNote(api: ApiClient, payload: ReturnType<typeof handPayload>, key: string): Promise<TaskOutcome<HandNoteAnswer>> {
  return floorWrite(api, 'POST', '/production/dispatch/handover', { body: payload, schema: noteAnswer, idempotencyKey: key })
}

/** The note with no voice: online first, kept on this phone when the network fails (the queue's andon.handover.write). */
export function writeHandoverNote(api: ApiClient, queue: KeepsActions, online: boolean, payload: ReturnType<typeof handPayload>) {
  return onlineFirst(queue, { online, kind: HANDOVER_WRITE, payload, attempt: (clientEventId) => postHandoverNote(api, payload, clientEventId) })
}

const seenAnswer = z.object({ note: z.object({ id: z.string(), seenAt: z.string().nullable() }) })
/** "Seen" of a note in the words shown (`version`: words saved since stay unread), for its writer: online first, kept on this phone with no network. */
export const seeHandoverNote = (api: ApiClient, queue: KeepsActions, online: boolean, noteId: string, version?: number) =>
  onlineFirst(queue, { online, kind: 'andon.handover.seen', payload: { noteId, ...(version ? { version } : {}) }, attempt: (key) => floorWrite(api, 'POST', `/production/baskets/team/handover/${seg(noteId)}/seen`, { body: version ? { version } : {}, schema: seenAnswer, idempotencyKey: key }) })

/** The voice of a saved note (announce, PUT, complete), online. */
export const sendHandoverVoice = (api: ApiClient, noteId: string, voice: NonNullable<HandDraft['voice']>) => uploadTo(api, `/production/baskets/team/handover/${seg(noteId)}/voice`, voice.blob, 'handover-voice', voice.seconds)

/** owr-s5-23 step 6: the voice's short link as the browser opens it (`browserAddress`: the local store's API path through this app's `/api`). */
const downloadAnswer = z.object({ download: z.object({ url: z.string().transform(browserAddress) }).passthrough() })

/** A short address to play a note's voice (the leader taps the Voice chip): `new Audio(…)` opens it as it is. */
export async function handoverVoiceUrl(api: ApiClient, noteId: string, fileId: string): Promise<TaskOutcome<string>> {
  const answer = await floorRead(api, `/production/baskets/team/handover/${seg(noteId)}/voice/${seg(fileId)}/download`, { schema: downloadAnswer })
  return answer.ok ? { ok: true, value: answer.value.download.url } : answer
}
