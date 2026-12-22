import type { ApiClient } from '../../../lib/api/client'
import { readHelpStation, type HelpStation } from '../../tasks/help/api'
import { keptHelp } from '../../tasks/help/kept'
import { helpOffer } from '../../tasks/help/six'
import type { KeepsActions } from '../../queue/online-first'
import { raiseCall, raisePayload, type HelpRead } from '../help/api'
import { raiseOutcome } from '../help/model'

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

/** What the call says: the reason in English, which the office reads, and in the words the person tapped. */
export const tellWords = (inEnglish: string, asTapped: string): string => (inEnglish === asTapped ? inEnglish : `${inEnglish} · ${asTapped}`)

export type TellOutcome = ReturnType<typeof raiseOutcome> | { readonly kind: 'noCall' }

export async function tellPiece(input: { readonly api: ApiClient; readonly queue: KeepsActions; readonly online: boolean; readonly deviceId: string | null; readonly read: Pick<HelpRead, 'basket'>; readonly note: string }): Promise<TellOutcome> {
  const answer = input.online ? await readHelpStation(input.api) : null
  const station: HelpStation | null = answer?.ok ? answer.value : (keptHelp(input.deviceId)?.value ?? null)
  const type = pieceCallOf((station?.tiles ?? []).map((tile) => tile.type))
  if (!type) return answer && !answer.ok ? { kind: 'problem', problem: answer.problem } : { kind: 'noCall' }
  return raiseOutcome(await raiseCall(input.api, input.queue, input.online, { ...raisePayload(type.id, input.read), note: input.note }, { code: input.read.basket.code, typeCode: type.code }))
}
