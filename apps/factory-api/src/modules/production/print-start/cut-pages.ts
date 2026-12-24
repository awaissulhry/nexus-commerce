import type { FactoryClient } from '@nexus/factory-db'
import type { SaidOnIt } from '@nexus/factory-domain/production/print-start/fresh'
import { DRAWING_PAGES_ACTION } from '@nexus/factory-domain/production/print-start/pages'
import type { CommandTx } from '../../../core/command'

/** A line's page that was taken out of an approved drawing (./pages.ts): of which file, the how-many-th page of how many, and what is in that file. */
export interface CutPage {
  readonly from: string
  readonly page: number
  readonly of: number
  readonly sha256: string
}

/** Of these files: the ones that are such a page. Kept in the history of the file itself: the database lets only a copy with the same bytes name its source. */
export async function cutPagesOf(db: FactoryClient | CommandTx, fileIds: readonly string[]): Promise<Map<string, CutPage>> {
  if (fileIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { action: DRAWING_PAGES_ACTION, recordType: 'StoredFile', recordId: { in: [...new Set(fileIds)] } }, select: { recordId: true, after: true } })
  return new Map(
    rows.flatMap((row) => {
      const { cutFrom, page, of, sha256 } = (row.after ?? {}) as { cutFrom?: unknown; page?: unknown; of?: unknown; sha256?: unknown }
      return row.recordId && typeof cutFrom === 'string' && typeof page === 'number' && typeof of === 'number' && typeof sha256 === 'string'
        ? [[row.recordId, { from: cutFrom, page, of, sha256 }] as const]
        : []
    }),
  )
}

/** A page of this drawing. What counts is what is in it: the same drawing approved again is the same drawing, and its pages stay as they are. */
export const isPageOf = (page: CutPage | undefined, file: { readonly id: string; readonly sha256: string | null }): boolean => page !== undefined && (page.from === file.id || page.sha256 === file.sha256)

/** What was said on these files in the window of the pages: when a person chose them, or said that they stay, and in which state (fresh.ts SaidOnIt); and the product they were said for last. */
export async function seenOf(db: FactoryClient | CommandTx, fileIds: readonly string[]): Promise<Map<string, { readonly said: readonly SaidOnIt[]; readonly product: string | null }>> {
  if (fileIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { action: DRAWING_PAGES_ACTION, recordType: 'StoredFile', recordId: { in: [...new Set(fileIds)] } }, select: { recordId: true, at: true, after: true }, orderBy: [{ at: 'asc' }, { id: 'asc' }] })
  const out = new Map<string, { said: SaidOnIt[]; product: string | null }>()
  for (const row of rows) {
    const { seen, question, product, kept } = (row.after ?? {}) as { seen?: unknown; question?: unknown; product?: unknown; kept?: unknown }
    if (!row.recordId || typeof seen !== 'string') continue
    const now = out.get(row.recordId) ?? { said: [], product: null }
    now.said.push({ token: seen, question: typeof question === 'string' ? question : null, at: row.at.getTime(), kept: kept === true })
    if (typeof product === 'string') now.product = product
    out.set(row.recordId, now)
  }
  return out
}
