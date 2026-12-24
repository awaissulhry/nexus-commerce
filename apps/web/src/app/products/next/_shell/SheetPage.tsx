'use client'

/**
 * The frame of the Products and the Listings page (2026-12-24, the low layout; Owner rules: a sheet page is full width like
 * the Product Edit Studio, the page scrolls and then the grid docks).
 *
 *   band     one 48px row, pinned: the title, how much there is, the state, the page's buttons (DS `DetailHeader dense`)
 *   notices  what the page has to say (a warning), above the sheet: it scrolls away
 *   children the DS `GridSheet`: its toolbar, the column headers, the rows and the footer are exactly the screen below the band
 *
 * It is the DS `AreaFrame kind="sheet"` in the products shell's own scroll area (`.h10-main`), so the docking is the DS's.
 */
import type { ReactNode } from 'react'

import { AreaFrame } from '@/design-system/patterns'

import styles from './sheetPage.module.css'

export function SheetPage({ band, notices, children }: { band: ReactNode; notices?: ReactNode; children: ReactNode }) {
  return (
    <AreaFrame kind="sheet" name="products" phoneTouch subheader={<div className={styles.band}>{band}</div>}>
      {notices != null && notices !== false && <div className={styles.notices}>{notices}</div>}
      {children}
    </AreaFrame>
  )
}
