/**
 * One line a day in Channels about messages that came and were not taken in: what, how often, when last. Never a word of a message.
 * It is a row of the inbound ledger, so it stands with the messages (Channels › Activity, Sync logs) and expires with them.
 * (`services/shopify/other-shop-note.ts` writes the same kind of line for a shop that is not connected.)
 */
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { raiseChannelAlert } from '../channel-alerts.service.js'
import { recordInbound, type VerifiedBy } from './ledger.js'

const PLACE = 'Europe/Rome'
/** Lines about messages, not messages: "the last message" never means one of these. */
export const NOTE_EVENTS = ['another shop', 'orders not read', 'two businesses'] as const

export interface DailyNote {
  channel: string
  event: (typeof NOTE_EVENTS)[number]
  /** What the line is about: one line for each of these and day. */
  key: string
  connectionId?: string | null
  verifiedBy: VerifiedBy
  /** The first words of the line. "It came 3 times today, the last time at 19:05." follows by itself. */
  words: string
  bell: { title: string; body: string; href: string }
}

/** Runs inside the business the line is for. A line that cannot be written changes nothing about the answer to the channel. */
export async function writeDailyNote(note: DailyNote, now = new Date()): Promise<void> {
  try {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: PLACE }).format(now), clock = new Intl.DateTimeFormat('en-GB', { timeZone: PLACE, hour: '2-digit', minute: '2-digit' }).format(now)
    const row = await recordInbound({ channel: note.channel, eventType: note.event, externalId: `${note.event}:${note.key}:${day}`, rawBody: null, payload: {}, signatureOk: true, verifiedBy: note.verifiedBy, connectionId: note.connectionId ?? null, status: 'dlq', lastError: note.words })
    if (!row.id) return
    const { deliveries } = await prisma.webhookEvent.findUniqueOrThrow({ where: { id: row.id }, select: { deliveries: true } })
    const words = `${note.words} It came ${deliveries === 1 ? 'once' : `${deliveries} times`} today, the last time at ${clock}.`
    await prisma.webhookEvent.updateMany({ where: { id: row.id }, data: { lastError: words, error: words } })
    await raiseChannelAlert({ kind: 'channel-notification-unresolved', severity: 'warn', ...note.bell, entityType: note.event, entityId: note.key })
  } catch (error) {
    logger.warn('[cx-ingress] a line about messages could not be written', { channel: note.channel, event: note.event, error: error instanceof Error ? error.message : String(error) })
  }
}
