/**
 * Messages › Settings — one row per business (MessageSettings); no row = the defaults. The automatic switch and its yes are
 * changed only by services/messages/automation (their own routes), never by `saveSettings`.
 */
import type { Prisma } from '@prisma/client'
import { MESSAGE_CHANNELS, MESSAGE_TOPICS, type MessageSettingsView, type MessageTopic } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { refuse } from './refusal.js'

type Db = Prisma.TransactionClient | typeof prisma
export const DEFAULT_SETTINGS: MessageSettingsView = { goals: {}, redBeforeHours: 4, owners: [], signatureOn: false, signature: null, keepMonths: 24, translateIn: true, version: 0 }

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const whole = (value: unknown, from: number, to: number): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= from && value <= to ? value : null)

function goalsOf(value: unknown): MessageSettingsView['goals'] {
  return Object.fromEntries(Object.entries(record(value)).filter(([channel, hours]) => (MESSAGE_CHANNELS as readonly string[]).includes(channel) && whole(hours, 1, 720) !== null))
}
function ownersOf(value: unknown): MessageSettingsView['owners'] {
  return (Array.isArray(value) ? value : []).map(record)
    .filter((row) => (row.topic === 'ALL' || (MESSAGE_TOPICS as readonly unknown[]).includes(row.topic)) && typeof row.userId === 'string' && row.userId)
    .map((row) => ({ topic: row.topic as MessageTopic | 'ALL', userId: row.userId as string }))
}

/** The settings of this business, the defaults when nobody saved any. */
export async function readSettings(db: Db = prisma): Promise<MessageSettingsView> {
  const row = await db.messageSettings.findFirst()
  if (!row) return DEFAULT_SETTINGS
  return {
    goals: goalsOf(row.goals), redBeforeHours: row.redBeforeHours, owners: ownersOf(row.owners), signatureOn: row.signatureOn,
    signature: row.signature, keepMonths: row.keepMonths, translateIn: row.translateIn, version: row.version,
  }
}

/** Saves what the page sends; `version` is the one it read (another one = somebody was faster: 409). */
export async function saveSettings(input: Record<string, unknown>, actor: string): Promise<MessageSettingsView> {
  const data: Prisma.MessageSettingsUncheckedUpdateInput = {}
  if ('goals' in input) {
    const goals = goalsOf(input.goals)
    if (Object.keys(goals).length !== Object.keys(record(input.goals)).length) refuse('BAD_INPUT', 'A reply goal is a whole number of hours, from 1 to 720.')
    data.goals = goals as Prisma.InputJsonValue
  }
  if ('redBeforeHours' in input) data.redBeforeHours = whole(input.redBeforeHours, 1, 24) ?? refuse('BAD_INPUT', 'Red starts 1 to 24 hours before the end.')
  if ('owners' in input) {
    const owners = ownersOf(input.owners)
    if (!Array.isArray(input.owners) || owners.length !== input.owners.length) refuse('BAD_INPUT', 'Each line needs a topic and a person.')
    data.owners = owners as unknown as Prisma.InputJsonValue
  }
  if ('signatureOn' in input) data.signatureOn = input.signatureOn === true
  if ('signature' in input) {
    const signature = typeof input.signature === 'string' ? input.signature.trim() : ''
    if (signature.length > 300) refuse('BAD_INPUT', 'The signature is at most 300 signs.')
    data.signature = signature || null
  }
  if ('keepMonths' in input) data.keepMonths = whole(input.keepMonths, 1, 120) ?? refuse('BAD_INPUT', 'Keep the chats for 1 to 120 months.')
  if ('translateIn' in input) data.translateIn = input.translateIn === true
  const seen = whole(input.version, 0, Number.MAX_SAFE_INTEGER) ?? 0
  await prisma.$transaction(async (tx) => {
    const before = await readSettings(tx)
    if (before.version !== seen) refuse('VERSION')
    if (seen === 0) await tx.messageSettings.create({ data: { ...(data as Prisma.MessageSettingsUncheckedCreateInput), updatedBy: actor } })
    else {
      const { count } = await tx.messageSettings.updateMany({ where: { version: seen }, data: { ...data, version: seen + 1, updatedBy: actor } })
      if (count === 0) refuse('VERSION')
    }
    await tx.auditLog.create({ data: { userId: actor, entityType: 'MessageSettings', entityId: workspaceIdForQuery(), action: 'message-settings.save', before: before as never, after: { ...before, ...data } as never } })
  })
  return readSettings()
}
