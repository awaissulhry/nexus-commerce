import { z } from 'zod'

/** Who has a call now, as the office says it to its caller (apps/factory-api calls/heard.ts). Null: not known. */
export const heardSchema = z.object({ at: z.enum(['FLOOR', 'DESIGN_DESK', 'OFFICE']), now: z.boolean(), names: z.array(z.string()), more: z.number().optional(), phones: z.object({ sent: z.number(), shown: z.number(), nobody: z.boolean() }).optional() })
export type HeardWords = z.infer<typeof heardSchema>

export interface HeardCallLine {
  readonly status: string
  readonly heard?: HeardWords | null
  /** Who marked it seen, where a name may be said. */
  readonly seenBy?: string | null
}

export interface HeardSentence {
  readonly key: 'heard.sent' | 'heard.sentTo' | 'heard.sentToMore' | 'heard.sentFloor' | 'heard.office' | 'heard.desk' | 'heard.nobody' | 'heard.seen' | 'heard.seenBy'
  readonly names?: string
  /** How many have it besides those named. */
  readonly count?: number
  readonly tone: 'info' | 'danger'
}

/** The one true sentence about an open call that nobody comes to yet; null: somebody comes, or it is closed (the card says that). */
export function heardLineOf(call: HeardCallLine): HeardSentence | null {
  if (call.status === 'SEEN') return call.seenBy ? { key: 'heard.seenBy', names: call.seenBy, tone: 'info' } : { key: 'heard.seen', tone: 'info' }
  if (call.status !== 'SENT') return null
  const heard = call.heard ?? null
  if (!heard) return { key: 'heard.sent', tone: 'info' }
  if (heard.at === 'OFFICE') return { key: 'heard.office', tone: 'info' }
  // A question to the designer: by name to who is on the order (an older server names nobody).
  if (heard.at === 'DESIGN_DESK') return heard.names.length > 0 ? { key: 'heard.sentTo', names: heard.names.join(', '), tone: 'info' } : { key: 'heard.desk', tone: 'info' }
  if (!heard.now) return { key: 'heard.nobody', tone: 'danger' }
  if (heard.names.length > 0 && (heard.more ?? 0) > 0) return { key: 'heard.sentToMore', names: heard.names.join(', '), count: heard.more!, tone: 'info' }
  return heard.names.length > 0 ? { key: 'heard.sentTo', names: heard.names.join(', '), tone: 'info' } : { key: 'heard.sentFloor', tone: 'info' }
}

/**
 * To whom it went, before what their phones did ("Sent to Omar. 2 phones show your call …"), as one line; null: nobody was named. Two lines
 * would say "not seen" and "shown" of the same moment.
 */
export function sentToOf(call: HeardCallLine): { readonly key: 'heard.to' | 'heard.toMore'; readonly names: string; readonly count?: number } | null {
  const line = heardLineOf(call)
  if (line?.key === 'heard.sentTo') return { key: 'heard.to', names: line.names! }
  if (line?.key === 'heard.sentToMore') return { key: 'heard.toMore', names: line.names!, count: line.count! }
  return null
}

/** The first line says that it waits for somebody to see it: what the phones did says that better. */
export const saysSentOnly = (line: HeardSentence | null): boolean => line !== null && (line.key === 'heard.sent' || line.key === 'heard.sentTo' || line.key === 'heard.sentToMore' || line.key === 'heard.sentFloor' || line.key === 'heard.office')

export interface PhonesSentence {
  readonly key: 'heard.rang' | 'heard.rung' | 'heard.noPhone'
  readonly count: number
  readonly tone: 'info' | 'danger'
}

/**
 * What the alarm of the call did on the phones that sleep: how many of them said themselves that they show it, else how many it was sent to;
 * or that no phone could be reached. Null: it did not ring, or somebody comes.
 */
export function phonesLineOf(call: HeardCallLine): PhonesSentence | null {
  const phones = call.heard?.phones
  if (!phones || (call.status !== 'SENT' && call.status !== 'SEEN')) return null
  if (phones.nobody) return { key: 'heard.noPhone', count: 0, tone: 'danger' }
  return phones.shown > 0 ? { key: 'heard.rang', count: phones.shown, tone: 'info' } : { key: 'heard.rung', count: phones.sent, tone: 'info' }
}
