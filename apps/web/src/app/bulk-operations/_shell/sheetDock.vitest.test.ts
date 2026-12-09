import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

/*
 * Owner D16 (12-09) — the bulk sheet docks under the pinned band; every other sheet keeps its height. Pinned at the source
 * (the layout itself is measured in the browser: see the PR): the DS rule's fallback IS the old formula, the dock variable
 * is not registered (a registered <length> would always have a value and the fallback would never apply), and only the
 * frame's `sheet` kind pins its band and stamps the dock.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

describe('the sheet docks under a pinned band (Owner D16)', () => {
  it('the DS sheet height reads the dock, and falls back to exactly the old formula when it is unset', () => {
    const css = uncommented(read('../../../../../../packages/ui/src/grid/theme/grid.css'))
    expect(css).toContain('.nds-grid-sheet { display: flex; flex-direction: column; height: calc(100dvh - var(--nds-grid-sheet-dock, calc(var(--nds-grid-sheet-top, 0px) + var(--nds-grid-sheet-gutter, 8px)))); min-height: var(--nds-grid-sheet-min, 360px); }')
    expect(css).not.toMatch(/@property --nds-grid-sheet-dock/)
  })

  it('only the sheet kind pins the band and stamps the measured dock on its own slot', () => {
    const frame = read('./BulkOperationsFrame.tsx')
    expect(frame).toContain("{kind === 'sheet' ? <div ref={band} className={styles.pinnedBand}>{subheader}</div> : subheader}")
    expect(frame).toContain("style={kind === 'sheet' && dock !== null ? { ['--nds-grid-sheet-dock' as string]: `${dock}px` } as CSSProperties : undefined}")
    const shell = uncommented(read('./bulk-operations-shell.module.css'))
    expect(shell).toMatch(/\.pinnedBand \{\s*position: sticky;\s*top: 0;/)
    // The page grows with its content, so the band stays pinned for the whole scroll.
    expect(shell).toMatch(/\.sheet \{[^}]*flex: 1 0 auto;/)
    expect(uncommented(read('../_page/bulkOps.module.css'))).not.toContain('--nds-grid-sheet-min')
  })
})
