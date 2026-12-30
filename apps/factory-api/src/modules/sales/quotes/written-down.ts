import { ANSWER_WAYS, type AnswerWay } from '@nexus/factory-domain/sales/quotes/their-answer'
import type { Reader } from './frozen'

/** An answer that somebody of the office wrote down: who said it, how and on what day, and who wrote it. */
export interface WrittenDown {
  readonly versionId: string
  readonly way: AnswerWay
  readonly name: string
  readonly on: string
  readonly byId: string | null
  readonly at: Date
}

/** The answers written down on this quote, by their audit rows. */
export async function writtenDownOn(db: Reader, quoteId: string): Promise<WrittenDown[]> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'Quote', recordId: quoteId, action: { in: ['quotes.accept', 'quotes.decline'] } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { after: true, actorId: true, at: true } })
  return rows.flatMap((row) => {
    const said = (row.after ?? {}) as { readonly writtenDown?: unknown; readonly versionId?: unknown; readonly way?: unknown; readonly name?: unknown; readonly on?: unknown }
    const way = ANSWER_WAYS.find((one) => one === said.way)
    return said.writtenDown === true && way && typeof said.versionId === 'string' && typeof said.name === 'string' && typeof said.on === 'string' ? [{ versionId: said.versionId, way, name: said.name, on: said.on, byId: row.actorId, at: row.at }] : []
  })
}
