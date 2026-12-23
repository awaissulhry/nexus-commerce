import type { FactoryClient } from '@nexus/factory-db'
import { DRAWING_PAGES_ACTION } from '@nexus/factory-domain/production/print-start/pages'
import type { CommandTx } from '../../../core/command'

/** A line's page that was taken out of an approved drawing (./pages.ts): of which file, the how-many-th page of how many, and the place of that file in its yes. */
export interface CutPage {
  readonly from: string
  readonly page: number
  readonly of: number
  readonly nr: number
  /** How many files that yes was about. */
  readonly files: number
}

/** Of these files: the ones that are such a page. Kept in the history of the file itself: the database lets only a copy with the same bytes name its source. */
export async function cutPagesOf(db: FactoryClient | CommandTx, fileIds: readonly string[]): Promise<Map<string, CutPage>> {
  if (fileIds.length === 0) return new Map()
  const rows = await db.auditLog.findMany({ where: { action: DRAWING_PAGES_ACTION, recordType: 'StoredFile', recordId: { in: [...new Set(fileIds)] } }, select: { recordId: true, after: true } })
  return new Map(
    rows.flatMap((row) => {
      const { cutFrom, page, of, nr, files } = (row.after ?? {}) as { cutFrom?: unknown; page?: unknown; of?: unknown; nr?: unknown; files?: unknown }
      return row.recordId && typeof cutFrom === 'string' && typeof page === 'number' && typeof of === 'number' && typeof nr === 'number' && typeof files === 'number' ? [[row.recordId, { from: cutFrom, page, of, nr, files }] as const] : []
    }),
  )
}
