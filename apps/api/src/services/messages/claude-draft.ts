/**
 * Messages — the words Claude leaves in the write box of a chat for a person (agents/tools/buyer-answer.tools.ts, `save-answer-draft`). Nobody gets
 * anything: a person reads it, changes it, sends it or throws it away.
 *
 * One box, one draft, and a person's words come first: Claude writes only into an empty box, or over its OWN draft that nobody touched. A draft that
 * a person typed or changed (`savedByUserId`), one with a file on it, and one of an automatic message are never written over and never taken out.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { threadChanged } from '../message-events.service.js'
import { composerFor, COPIED, readThreadRow } from './thread-read.js'
import { loadPanelOrder } from './order-panel.js'
import { refuse } from './refusal.js'
import { recount } from './thread-store.js'

type Tx = Prisma.TransactionClient
export interface DraftWords { text: string; textEn: string | null; language: string; templateId?: string | null }
export type StandingDraft = { id: string; by: 'PERSON' | 'RULE' | 'CLAUDE'; words: DraftWords; at: Date }

const DRAFT = { id: true, body: true, bodyEn: true, language: true, templateId: true, via: true, runId: true, savedByUserId: true, updatedAt: true, _count: { select: { files: { where: { deletedAt: null } } } } } as const
/** The draft that stands in the box: the newest one that nobody copied away. */
export async function draftIn(threadId: string, db: Tx | typeof prisma = prisma): Promise<StandingDraft | null> {
  const row = await db.buyerMessage.findFirst({ where: { threadId, status: 'DRAFT', deletedAt: null, OR: [{ errorCode: null }, { errorCode: { not: COPIED } }] }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], select: DRAFT })
  if (!row) return null
  const by = row.runId ? 'RULE' : row.via === 'claude' && !row.savedByUserId && !row._count.files ? 'CLAUDE' : 'PERSON'
  return { id: row.id, by, at: row.updatedAt, words: { text: row.body, textEn: row.bodyEn, language: row.language, templateId: row.templateId } }
}

export const NOT_OVER: Record<'PERSON' | 'RULE', string> = {
  PERSON: 'A person has a draft in this chat. It is not written over: show your words to the person instead.',
  RULE: 'The draft of an automatic message waits in this chat. It is not written over: a person sends it or stops it first.',
}
const lock = (tx: Tx, threadId: string) => tx.$queryRaw`SELECT id FROM "BuyerThread" WHERE id = ${threadId} FOR UPDATE`
const audit = (tx: Tx, actor: string | null, messageId: string, action: string, threadId: string) => tx.auditLog.create({ data: { userId: actor, entityType: 'BuyerMessage', entityId: messageId, action, after: { threadId, by: 'claude' } } })

/** Puts the words into the box, or over Claude's own untouched draft. */
export async function saveClaudeDraft(threadId: string, words: DraftWords, actor: string | null): Promise<{ messageId: string }> {
  const thread = await readThreadRow(threadId)
  if (!thread || thread.deletedAt) return refuse('NOT_FOUND')
  const { route } = await composerFor(thread, await loadPanelOrder(thread.orderId), new Date())
  const messageId = await prisma.$transaction(async (tx) => {
    await lock(tx, threadId)
    const old = await draftIn(threadId, tx)
    if (old && old.by !== 'CLAUDE') refuse('HELD', NOT_OVER[old.by])
    // `savedByUserId` stays empty: it says "a person typed here".
    const data = { body: words.text, bodyEn: words.textEn, bodyEnBy: words.textEn ? 'AI' : null, language: words.language, templateId: words.templateId ?? null, errorCode: null, error: null, action: null, actionState: Prisma.DbNull }
    const { id } = old ? await tx.buyerMessage.update({ where: { id: old.id }, data, select: { id: true } })
      : await tx.buyerMessage.create({ data: { ...data, threadId, orderId: thread.orderId, direction: 'OUT', channel: thread.channel, route, connectionId: thread.connectionId, subject: thread.subject, status: 'DRAFT', via: 'claude' }, select: { id: true } })
    await audit(tx, actor, id, 'buyer-message.draft', threadId)
    await recount(tx, threadId)
    return id
  })
  threadChanged(threadId)
  return { messageId }
}

/** Takes Claude's own untouched draft out of the box again. */
export async function dropClaudeDraft(threadId: string, actor: string | null): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lock(tx, threadId)
    const old = await draftIn(threadId, tx)
    if (!old) return refuse('NOT_FOUND', 'There is no draft of Claude in this chat.')
    if (old.by !== 'CLAUDE') refuse('HELD', NOT_OVER[old.by])
    await audit(tx, actor, old.id, 'buyer-message.draft-gone', threadId)
    await tx.buyerMessage.delete({ where: { id: old.id } })
    await recount(tx, threadId)
  })
  threadChanged(threadId)
}
