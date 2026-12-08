'use client'

import { useMemo, useState } from 'react'

import { Button } from '@/design-system/primitives'
import { DEFAULT_FAMILY_PAGE_SIZE, SheetFamilyPager, createSheetSaveStatusStore } from '@/design-system/grid'

/**
 * The product sheet's family pager (Bulk operations DS-4, 2026-12-08): pages of whole families, 10 · 25 · 50 · 100 per page,
 * held — never disabled — while a save is on its way. In-memory only: nothing here reaches the server.
 *
 * Verify in light and dark, at 1280 and 390 px: "1–25 of 340 products" on the left, the page buttons and "Families per page"
 * on the right. Press "Start a save": Tab still reaches every page button, each says "Wait for the save to finish" and a
 * click changes nothing; the size list holds the other sizes with the same reason. "Finish the save" frees them.
 */
const FAMILIES = 340

export function SheetFamilyPagerExample() {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_FAMILY_PAGE_SIZE)
  const [saving, setSaving] = useState(false)
  const flag = useMemo(() => ({ saving: false }), [])
  const saveStatus = useMemo(() => createSheetSaveStatusStore(() => ({ pending: 0, saving: flag.saving, refused: 0, refusedRowIds: new Set<string>(), warned: 0, retryable: 0, offline: false })), [flag])
  const toggle = () => { flag.saving = !saving; setSaving(!saving); saveStatus.refreshCounts() }
  return (
    <div id="sheet-family-pager-example" style={{ display: 'grid', gap: 'var(--nds-space-8)', maxWidth: 760 }}>
      <SheetFamilyPager
        page={page}
        pageCount={Math.max(1, Math.ceil(FAMILIES / pageSize))}
        pageSize={pageSize}
        families={FAMILIES}
        onPage={setPage}
        onPageSize={(size) => { setPageSize(size); setPage(1) }}
        saveStatus={saveStatus}
      />
      <div><Button size="sm" onClick={toggle}>{saving ? 'Finish the save' : 'Start a save'}</Button></div>
    </div>
  )
}
