/** Messages › Templates — the saved answers, most used first, and where a channel's rules refuse one. READ ONLY. */
import { blockOf, checkMessage } from '@nexus/shared/message-check'
import { MESSAGE_TOPICS, type MessageRoute, type SavedTexts, type TemplateView } from '@nexus/shared/messages'
import { MESSAGE_LANGUAGES } from '@nexus/shared/message-language'
import prisma from '../../db.js'
import { isOld } from './automation/rule-text.js'

const ANSWER_ROUTE: Record<string, MessageRoute> = { AMAZON: 'AMAZON_MAIL', EBAY: 'EBAY' }
/** A text with its parts filled: "{size}" must not count as a gap when a saved answer is checked. */
const filled = (text: string) => text.replace(/\{[a-z][a-z _]{1,30}\}/gi, 'x')

export function refusedBy(texts: SavedTexts): TemplateView['refusedBy'] {
  return Object.entries(ANSWER_ROUTE).flatMap(([channel, route]) => {
    // A link part is a link once it is filled.
    const block = Object.values(texts).map((t) => blockOf(checkMessage({ text: filled((t?.text ?? '').replace(/\{product link\}/gi, 'https://link.example')), route }))).find((issue) => issue && issue.code !== 'EMPTY')
    return block ? [{ channel, words: block.words }] : []
  })
}

export async function readTemplates(now = new Date()): Promise<TemplateView[]> {
  const since = new Date(now.getTime() - 30 * 86_400_000)
  const [rows, used] = await Promise.all([
    prisma.messageTemplate.findMany({ where: { deletedAt: null }, orderBy: [{ usedCount: 'desc' }, { name: 'asc' }] }),
    prisma.buyerMessage.groupBy({ by: ['templateId'], where: { templateId: { not: null }, status: 'SENT', sentAt: { gte: since } }, _count: { _all: true } }),
  ])
  const counts = new Map(used.map((row) => [row.templateId, row._count._all]))
  return rows.map((row) => {
    const texts = (row.texts ?? {}) as SavedTexts
    return { id: row.id, name: row.name, topic: MESSAGE_TOPICS.find((t) => t === row.topic) ?? null, shortcut: row.shortcut, texts, channels: row.channels, usedCount: row.usedCount, used30: counts.get(row.id) ?? 0, lastUsedAt: row.lastUsedAt?.toISOString() ?? null, refusedBy: refusedBy(texts), version: row.version, old: MESSAGE_LANGUAGES.filter((language) => isOld(texts, language)) }
  })
}
