import type { FactoryClient } from '@nexus/factory-db'
import { DRAWING_PAGES_ACTION } from '@nexus/factory-domain/production/print-start/pages'
import type { CommandTx } from '../../../core/command'

/** A line's page that was taken out of an approved drawing (./pages.ts): of which file, the how-many-th page of how many, and what is in that file. */
export interface CutPage {
  readonly from: string
  readonly page: number
  readonly of: number
  readonly sha256: string
  /** The questions about another drawing for which a person said: this product keeps the page it has. */
  readonly keptFor: ReadonlySet<string>
}

/** Of these files: the ones that are such a page. Kept in the history of the file itself: the database lets only a copy with the same bytes name its source. */
export async function cutPagesOf(db: FactoryClient | CommandTx, fileIds: readonly string[]): Promise<Map<string, CutPage>> {
  if (fileIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { action: DRAWING_PAGES_ACTION, recordType: 'StoredFile', recordId: { in: [...new Set(fileIds)] } }, select: { recordId: true, after: true } })
  const kept = new Map<string, Set<string>>()
  for (const row of rows) {
    const { keptFor } = (row.after ?? {}) as { keptFor?: unknown }
    if (row.recordId && typeof keptFor === 'string') kept.set(row.recordId, (kept.get(row.recordId) ?? new Set()).add(keptFor))
  }
  return new Map(
    rows.flatMap((row) => {
      const { cutFrom, page, of, sha256 } = (row.after ?? {}) as { cutFrom?: unknown; page?: unknown; of?: unknown; sha256?: unknown }
      return row.recordId && typeof cutFrom === 'string' && typeof page === 'number' && typeof of === 'number' && typeof sha256 === 'string'
        ? [[row.recordId, { from: cutFrom, page, of, sha256, keptFor: kept.get(row.recordId) ?? new Set<string>() }] as const]
        : []
    }),
  )
}

/** A page of this drawing. What counts is what is in it: the same drawing approved again is the same drawing, and its pages stay as they are. */
export const isPageOf = (page: CutPage | undefined, file: { readonly id: string; readonly sha256: string | null }): boolean => page !== undefined && (page.from === file.id || page.sha256 === file.sha256)
