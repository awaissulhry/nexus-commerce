'use client'

/** A row that is being read: grey shapes where the picture, the two lines and the numbers will be, at the row's own height,
 *  so nothing jumps when the products arrive. AG draws one per row it waits for (`serverSideInitialRowCount`). */
import { Skeleton } from '@/design-system/primitives'
import type { ICellRendererParams } from '@/design-system/grid'
import styles from './sheetPage.module.css'

/** Different widths, the same for the same row: a page of equal bars reads as a broken table. */
const width = (index: number, base: number, spread: number) => `${base + ((index * 37) % spread)}%`

export function LoadingRow({ node }: Pick<ICellRendererParams, 'node'>) {
  return <GreyRow index={node?.rowIndex ?? 0} height={node?.rowHeight ?? 60} />
}

/** The same rows before the grid itself can draw (its saved layout is on its way): the header's band, then a screen of rows. */
export function LoadingSheet({ row, header, rows = 14 }: { row: number; header: number; rows?: number }) {
  return (
    <div className={styles.loadingSheet} role="status" aria-label="Loading">
      <div className={styles.loadingHead} style={{ height: header }} />
      {Array.from({ length: rows }, (_, i) => <div key={i} className={styles.loadingLine} style={{ height: row }}><GreyRow index={i} height={row} /></div>)}
    </div>
  )
}

function GreyRow({ index, height }: { index: number; height: number }) {
  const picture = Math.min(56, Math.max(28, height - 6))
  return (
    <div className={styles.loading} aria-hidden>
      <Skeleton width={picture} height={picture} radius={6} />
      <span className={styles.loadingWords}><Skeleton width={width(index, 46, 40)} height={11} /><Skeleton width={width(index + 3, 24, 26)} height={9} /></span>
      <span className={styles.loadingFacts}>{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} width={52 + ((index + i) * 13) % 34} height={10} />)}</span>
    </div>
  )
}
