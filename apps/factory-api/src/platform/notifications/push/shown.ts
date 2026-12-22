import { createHmac, timingSafeEqual } from 'node:crypto'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { VapidKeys } from './web-push'

/**
 * "This phone showed it": a push service only says that it took a message, so the phone itself answers when it put the alarm on its screen
 * (the web's service worker, POST /push/shown). What it answers with is a word of the server's own, sent inside the encrypted push: which
 * ring (or which phone's test) of which tenant, signed. Nothing else can be said with it, and saying it twice changes nothing.
 *
 *   <tenantId>.<RING | PHONE>.<id>.<signature>
 *
 * Signed with a key made of the server's private push key, so it exists exactly where pushes are sent; new keys end the words of before.
 */

export const SHOWN_THINGS = ['RING', 'PHONE'] as const
export type ShownThing = (typeof SHOWN_THINGS)[number]
export interface ShownWord {
  readonly tenantId: string
  readonly thing: ShownThing
  readonly id: string
}

const signatureOf = (vapid: VapidKeys, text: string): string => createHmac('sha256', createHmac('sha256', vapid.privateKey).update('factory push: shown').digest()).update(text).digest().subarray(0, 24).toString('base64url')

export function shownWordOf(vapid: VapidKeys, word: ShownWord): string {
  const text = `${word.tenantId}.${word.thing}.${word.id}`
  return `${text}.${signatureOf(vapid, text)}`
}

/** What a phone's answer says; null: not one of ours. */
export function readShownWord(vapid: VapidKeys, value: string): ShownWord | null {
  const [tenantId, thing, id, signature, ...rest] = value.split('.')
  if (rest.length > 0 || !tenantId || !id || !signature || !isUuid(tenantId) || !isUuid(id) || !(SHOWN_THINGS as readonly string[]).includes(thing ?? '')) return null
  // Its very letters: a decoder would forgive a letter too many.
  const given = Buffer.from(signature)
  const right = Buffer.from(signatureOf(vapid, `${tenantId}.${thing}.${id}`))
  return given.length === right.length && timingSafeEqual(given, right) ? { tenantId, thing: thing as ShownThing, id } : null
}
