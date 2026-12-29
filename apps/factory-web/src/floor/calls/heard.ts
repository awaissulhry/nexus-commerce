import { z } from 'zod'
import { nobodyComes } from '@nexus/factory-domain/production/calls/rules'

/** Who has a call now, as the office says it to its caller (apps/factory-api calls/heard.ts). Null: not known. */
export const heardSchema = z.object({ at: z.enum(['FLOOR', 'DESIGN_DESK', 'OFFICE']), now: z.boolean(), names: z.array(z.string()), more: z.number().optional(), phones: z.object({ sent: z.number(), shown: z.number(), office: z.number().optional(), nobody: z.boolean(), /** Phones of people whose shift is over: they may be at home. */ home: z.number().optional() }).optional() })
export type HeardWords = z.infer<typeof heardSchema>

export interface HeardCallLine {
  readonly status: string
  readonly heard?: HeardWords | null
  /** A person is hurt: "seen" is no comfort while nobody has the call. */
  readonly hurt?: boolean
  /** Who marked it seen, where a name may be said. */
  readonly seenBy?: string | null
  /** A person is hurt: who said that they come, since when, and since when they are there. */
  readonly comers?: readonly { readonly at: string; readonly here: string | null }[]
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
  const heard = call.heard ?? null
  // Nobody has it on a screen, and no phone of the floor took it either: a device of the office may stand in an empty room.
  const nobody = heard?.at === 'FLOOR' && !heard.now && !(heard.phones && heard.phones.sent > 0)
  if (call.status === 'SEEN' && !(call.hurt && nobody)) return call.seenBy ? { key: 'heard.seenBy', names: call.seenBy, tone: 'info' } : { key: 'heard.seen', tone: 'info' }
  if (!nobodyComes(call)) return null
  if (!heard) return { key: 'heard.sent', tone: 'info' }
  if (heard.at === 'OFFICE') return { key: 'heard.office', tone: 'info' }
  // A question to the designer: by name to who is on the order (an older server names nobody).
  if (heard.at === 'DESIGN_DESK') return heard.names.length > 0 ? { key: 'heard.sentTo', names: heard.names.join(', '), tone: 'info' } : { key: 'heard.desk', tone: 'info' }
  if (nobody) return { key: 'heard.nobody', tone: 'danger' }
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
  readonly key: 'heard.rang' | 'heard.rung' | 'heard.noPhone' | 'heard.noFloorPhone'
  readonly count: number
  /** The devices of the office that show it: said for themselves, for one may be a computer in an empty room. */
  readonly office: number
  /** No phone at work took it, but these did: their person's shift is over. Said last, and never instead of what to do. */
  readonly home: number
  readonly tone: 'info' | 'danger'
}

/**
 * What the alarm of the call did on the phones that sleep: how many of them said themselves that they show it, else how many it was sent to;
 * or that no phone could be reached. Null: it did not ring, or somebody comes.
 */
export function phonesLineOf(call: HeardCallLine): PhonesSentence | null {
  const phones = call.heard?.phones
  if (!phones || !nobodyComes(call)) return null
  const office = phones.office ?? 0
  const home = phones.sent === 0 ? (phones.home ?? 0) : 0
  if (phones.nobody && home === 0) return { key: 'heard.noPhone', count: 0, office: 0, home, tone: 'danger' }
  if (phones.sent === 0) return { key: 'heard.noFloorPhone', count: 0, office, home, tone: 'danger' }
  return phones.shown > 0 ? { key: 'heard.rang', count: phones.shown, office, home, tone: 'info' } : { key: 'heard.rung', count: phones.sent, office, home, tone: 'info' }
}
