import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

/*
 * Owner D16 (12-09) — the bulk sheet docks under the pinned band. The band, the slot and the measured dock are the DS
 * `AreaFrame` now (Stock UI PR 0; pinned by `packages/ui/src/patterns/areaFrame.vitest.test.ts`). Here only what is Bulk
 * operations' own: the frame renders the DS frame with its `kind`, the area's fallback room keys on the DS frame's marker,
 * and the bulk sheet's page sets no floor of its own.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

describe('the bulk sheet docks under a pinned band (Owner D16)', () => {
  it('the frame renders the DS AreaFrame with its kind, and no longer measures or styles the dock itself', () => {
    const frame = read('./BulkOperationsFrame.tsx')
    expect(frame).toContain('<AreaFrame ref={root} kind={kind} phoneTouch subheader={subheader}>{children}</AreaFrame>')
    expect(frame).not.toMatch(/useLayoutEffect|ResizeObserver|--nds-grid-sheet-dock' as string/)
    const shell = uncommented(read('./bulk-operations-shell.module.css'))
    expect(shell).not.toMatch(/\.(frame|content|sheet|pinnedBand) \{/)
    expect(shell).toContain('.shell:not(:has(> [data-area-frame]))')
    expect(uncommented(read('../_page/bulkOps.module.css'))).not.toContain('--nds-grid-sheet-min')
  })
})
