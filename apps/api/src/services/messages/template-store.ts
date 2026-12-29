/** Messages › Templates — saving a saved answer. Reading them is template-read.ts; filling one is the write box. */
import type { Prisma } from '@prisma/client'
import { MESSAGE_TOPICS, type SavedTexts } from '@nexus/shared/messages'
import prisma from '../../db.js'
import { changedTexts } from './automation/text-store.js'
import { refuse } from './refusal.js'

const MAX_TEXT = 5_000
const CHANNELS = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY', 'INSTAGRAM', 'MESSENGER', 'WHATSAPP']
type Tx = Prisma.TransactionClient
type Fields = { name?: string; topic?: string | null; shortcut?: string | null; channels?: string[]; texts?: SavedTexts }

function readInput(input: Record<string, unknown>, before: SavedTexts, now: Date): Fields {
  const out: Fields = {}
  if ('name' in input) { const name = typeof input.name === 'string' ? input.name.trim() : ''; out.name = name && name.length <= 80 ? name : refuse('BAD_INPUT', 'Give the answer a name of at most 80 signs.') }
  if ('topic' in input) out.topic = input.topic === null ? null : MESSAGE_TOPICS.find((t) => t === input.topic) ?? refuse('BAD_INPUT')
  if ('shortcut' in input) {
    const word = typeof input.shortcut === 'string' ? input.shortcut.trim().replace(/^\//, '').toLowerCase() : ''
    out.shortcut = !word ? null : /^[a-z0-9][a-z0-9-]{0,19}$/.test(word) ? word : refuse('BAD_INPUT', 'The short word has letters, numbers and “-” only, at most 20 signs.')
  }
  if ('channels' in input) out.channels = Array.isArray(input.channels) ? CHANNELS.filter((c) => (input.channels as unknown[]).includes(c)) : []
  if ('texts' in input) {
    out.texts = changedTexts(before, input.texts, now)
    if (!Object.keys(out.texts).length) refuse('CHECK', 'Write the answer in at least one language.')
    if (Object.values(out.texts).some((t) => t!.text.length > MAX_TEXT)) refuse('CHECK', `An answer is at most ${MAX_TEXT.toLocaleString('en-GB')} signs long.`)
  }
  return out
}
/** Name and short word are single: refuses one that another answer has. The deleted answers that still hold one are given back. READ ONLY. */
async function heldByDeleted(db: Tx | typeof prisma, fields: Fields, id: string | null): Promise<{ id: string; name: string }[]> {
  const held: { id: string; name: string }[] = []
  for (const key of ['name', 'shortcut'] as const) {
    const value = fields[key]
    if (!value) continue
    const other = await db.messageTemplate.findFirst({ where: { [key]: value, ...(id ? { id: { not: id } } : {}) }, select: { id: true, name: true, deletedAt: true } })
    if (!other) continue
    if (!other.deletedAt) refuse(key === 'name' ? 'NAME' : 'SHORTCUT')
    if (!held.some((one) => one.id === other.id)) held.push(other)
  }
  return held
}
/** A deleted answer gives both free again; its row stays, because sent messages name it. */
async function mustBeFree(tx: Tx, fields: Fields, id: string | null): Promise<void> {
  for (const other of await heldByDeleted(tx, fields, id)) await tx.messageTemplate.update({ where: { id: other.id }, data: { shortcut: null, name: `${other.name} (deleted ${other.id.slice(-6)})` } })
}

export interface TemplateNow { id: string; name: string; topic: string | null; shortcut: string | null; channels: string[]; texts: SavedTexts; version: number; deleted: boolean }
/** One saved answer as it stands, also a deleted one; null = it is not in this business. */
export async function templateNow(id: string): Promise<TemplateNow | null> {
  const row = await prisma.messageTemplate.findFirst({ where: { id }, select: { id: true, name: true, topic: true, shortcut: true, channels: true, texts: true, version: true, deletedAt: true } })
  return row && { id: row.id, name: row.name, topic: row.topic, shortcut: row.shortcut, channels: row.channels, texts: (row.texts ?? {}) as SavedTexts, version: row.version, deleted: !!row.deletedAt }
}
/** What a save would store, by the same rules as the save itself; `before` null = a new answer. Refuses in words. READ ONLY. */
export async function checkTemplate(input: Record<string, unknown>, before: TemplateNow | null, now = new Date()): Promise<Omit<TemplateNow, 'id' | 'version' | 'deleted'>> {
  const fields = readInput(input, before?.texts ?? {}, now)
  if (!before && !fields.name) refuse('BAD_INPUT', 'Give the answer a name first.')
  if (!before && !fields.texts) refuse('CHECK', 'Write the answer in at least one language.')
  await heldByDeleted(prisma, fields, before?.id ?? null)
  const after = { name: before?.name ?? '', topic: before?.topic ?? null, shortcut: before?.shortcut ?? null, channels: before?.channels ?? [], texts: before?.texts ?? {}, ...fields }
  return after
}
const history = (tx: Tx, actor: string, entityId: string, action: string, before: unknown, after: unknown) => tx.auditLog.create({ data: { userId: actor, entityType: 'MessageTemplate', entityId, action, before: before as never, after: after as never } })

export async function createTemplate(input: Record<string, unknown>, actor: string, now = new Date()): Promise<string> {
  const fields = readInput(input, {}, now)
  if (!fields.name) refuse('BAD_INPUT', 'Give the answer a name first.')
  if (!fields.texts) refuse('CHECK', 'Write the answer in at least one language.')
  return prisma.$transaction(async (tx) => {
    await mustBeFree(tx, fields, null)
    const { id } = await tx.messageTemplate.create({ data: { ...fields, createdBy: actor, updatedBy: actor } as never, select: { id: true } })
    await history(tx, actor, id, 'message-template.create', null, fields)
    return id
  })
}
export async function saveTemplate(id: string, input: Record<string, unknown>, actor: string, now = new Date()): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.messageTemplate.findFirst({ where: { id, deletedAt: null } })
    if (!row) return refuse('NOT_FOUND', 'This answer is not here any more.')
    if (row.version !== input.version) refuse('VERSION')
    const fields = readInput(input, (row.texts ?? {}) as SavedTexts, now)
    await mustBeFree(tx, fields, id)
    const { count } = await tx.messageTemplate.updateMany({ where: { id, version: row.version }, data: { ...fields, version: row.version + 1, updatedBy: actor } as never })
    if (!count) refuse('VERSION')
    await history(tx, actor, id, 'message-template.save', { name: row.name, topic: row.topic, shortcut: row.shortcut, channels: row.channels, texts: row.texts }, fields)
  })
}
/** Takes it out of the list; `back` brings it back (the Undo of the page). */
export async function deleteTemplate(id: string, actor: string, back = false): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.messageTemplate.findFirst({ where: { id, deletedAt: back ? { not: null } : null }, select: { name: true, shortcut: true } })
    if (!row) return refuse('NOT_FOUND', 'This answer is not here any more.')
    await tx.messageTemplate.update({ where: { id }, data: { deletedAt: back ? null : new Date(), updatedBy: actor } })
    await history(tx, actor, id, back ? 'message-template.restore' : 'message-template.delete', row, null)
  })
}
