import { z } from 'zod'

/** Who has a call now, as the office says it to its caller (apps/factory-api calls/heard.ts). Null: not known. */
export const heardSchema = z.object({ at: z.enum(['FLOOR', 'DESIGN_DESK', 'OFFICE']), now: z.boolean(), names: z.array(z.string()), more: z.number().optional() })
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
