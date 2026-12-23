import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { addDetails, readHelpStation, type HelpStation } from '../../tasks/help/api'
import { keptHelp } from '../../tasks/help/kept'
import { helpOffer, isPieceCall } from '../../tasks/help/six'
import type { KeepsActions } from '../../queue/online-first'
import { raiseCall, raisePayload, type HelpRead } from '../help/api'
import { NOTE_MAX } from '../../tasks/help/model'
import type { TaskProblem } from '../../tasks/shared/task-api'

/**
 * Nothing in the basket is good: it does not go on. A count with no good garment would carry it to the next department, where nobody has
 * anything to do with it and nobody reads why. It stays at its step and the team leader is told what is wrong ("A piece is bad", with the
 * reason): they send it back to who repairs it, or the worker makes it good here and presses Done.
 *
 * A worker's phone sends no basket back by itself: that is the leader's right.
 */

/** The call that says it: the site's own "a piece is bad", else its call for the team leader; null: the site has neither. */
export function pieceCallOf<Type extends { readonly id: string; readonly code: string }>(types: readonly Type[]): Type | null {
  const { six } = helpOffer(types, { onBasket: true })
  return (six.find((tile) => tile.picture === 'piece') ?? six.find((tile) => tile.picture === 'leader'))?.type ?? null
}

/**
 * The open call that says a garment of this basket is bad: the office's own, else the one still kept on this phone; null: none. Its Done asks once
 * whether everything is good now.
 */
export const openPieceCallOf = (problem: { readonly callId: string; readonly typeCode: string } | null, kept: string | null): string | null =>
  problem && isPieceCall(problem.typeCode) ? problem.callId : kept

/** What is wrong, in English and as it was tapped. */
export interface Told {
  readonly inEnglish: string
  readonly asTapped: string
}

/** What the call says: the reason in English, which the office reads, and in the words the person tapped. */
export const tellWords = (inEnglish: string, asTapped: string): string => (inEnglish === asTapped ? inEnglish : `${inEnglish} · ${asTapped}`)

/** What is said of nothing good among several: every kind with its number and its reason ("3 cannot be used: Torn; 2 to repair: Seam"). */
export const joinTold = (parts: readonly { readonly count: number | null; readonly inEnglish: string; readonly asTapped: string }[]): { readonly inEnglish: string; readonly asTapped: string } => {
  const join = (key: 'inEnglish' | 'asTapped') => parts.map((part) => (part.count === null ? part[key] : `${part.count} × ${part[key]}`)).join('; ')
  return { inEnglish: join('inEnglish'), asTapped: join('asTapped') }
}

/**
 *   told       the office has the call with this reason
 *   saved      kept on this phone: nobody knows of it yet, so the person goes to their leader
 *   notAdded   a call for this basket stands open already and the new reason could not be put on it: said, never "told"
 *   noCall     the site has no call that could say it
 */
export type TellOutcome = { readonly kind: 'told' | 'notAdded' | 'noCall' } | { readonly kind: 'saved'; readonly clientEventId: string } | { readonly kind: 'problem'; readonly problem: TaskProblem }

/** The words of an open call with the new ones behind them; the same said twice stands once. The new ones are never the part that is cut. */
export function wordsAdded(before: string | null | undefined, note: string): string {
  const old = before?.trim() ?? ''
  if (old === '') return note.slice(0, NOTE_MAX)
  if (old.includes(note)) return old
  const room = NOTE_MAX - note.length - 3
  return room <= 0 ? note.slice(0, NOTE_MAX) : `${old.slice(0, room)} + ${note}`
}

export async function tellPiece(input: { readonly api: ApiClient; readonly queue: KeepsActions; readonly online: boolean; readonly deviceId: string | null; readonly read: Pick<HelpRead, 'basket'>; readonly note: string }): Promise<TellOutcome> {
  const answer = input.online ? await readHelpStation(input.api) : null
  const station: HelpStation | null = answer?.ok ? answer.value : (keptHelp(input.deviceId)?.value ?? null)
  const type = pieceCallOf((station?.tiles ?? []).map((tile) => tile.type))
  if (!type) return answer && !answer.ok ? { kind: 'problem', problem: answer.problem } : { kind: 'noCall' }
  const sent = await raiseCall(input.api, input.queue, input.online, { ...raisePayload(type.id, input.read), note: input.note }, { code: input.read.basket.code, typeCode: type.code })
  if (sent.kept) return { kind: 'saved', clientEventId: sent.kept.clientEventId }
  if (!sent.answer) return { kind: 'problem', problem: { kind: 'unavailable' } }
  if (!sent.answer.ok) return sent.answer.problem.kind === 'refused' && sent.answer.problem.code === 'NO_STATION' ? { kind: 'noCall' } : { kind: 'problem', problem: sent.answer.problem }
  const { call, existing } = sent.answer.value
  // A call for this basket was open already: the server gives that one back, and the reason of now goes onto it.
  if (!existing || (call.note ?? '').includes(input.note)) return { kind: 'told' }
  return (await addDetails(input.api, call, { note: wordsAdded(call.note, input.note) }, newIdempotencyKey())).ok ? { kind: 'told' } : { kind: 'notAdded' }
}
