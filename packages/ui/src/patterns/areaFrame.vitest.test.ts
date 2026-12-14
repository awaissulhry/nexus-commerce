import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { sheetDockStyle } from './sheetDock'

/*
 * Owner D16 (12-09) — an area's sheet docks under its pinned band; every other sheet keeps its height. Ported from Bulk
 * operations' frame test when the frame moved into the DS (Stock UI PR 0). Pinned at the source (the layout itself is
 * measured in the browser): the DS sheet rule's fallback IS the old formula, the dock variable is not registered (a
 * registered <length> would always have a value and the fallback would never apply), and only the `sheet` kind pins its
 * band and stamps the dock.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const uncommented = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

describe('AreaFrame: the sheet docks under a pinned band (Owner D16)', () => {
  it('the DS sheet height reads the dock, and falls back to exactly the old formula when it is unset', () => {
    const css = uncommented(read('../grid/theme/grid.css'))
    expect(css).toContain('.nds-grid-sheet { display: flex; flex-direction: column; height: calc(100dvh - var(--nds-grid-sheet-dock, calc(var(--nds-grid-sheet-top, 0px) + var(--nds-grid-sheet-gutter, 8px)))); min-height: var(--nds-grid-sheet-min, 360px); }')
    expect(css).not.toMatch(/@property --nds-grid-sheet-dock/)
  })

  it('only the sheet kind pins the band and stamps the measured dock on its own slot', () => {
    const frame = read('./AreaFrame.tsx')
    expect(frame).toContain('{kind === \'sheet\' ? <div ref={band} className="nds-area-frame-band">{subheader}</div> : subheader}')
    expect(frame).toContain("style={kind === 'sheet' ? sheetDockStyle(dock, end) : undefined}")
    expect(frame).toContain("useSheetDock(band, kind === 'sheet')")
    const css = uncommented(read('../styles/patterns.css'))
    expect(css).toMatch(/\.nds-area-frame-band \{\s*position: sticky;\s*top: 0;\s*z-index: 3;\s*background: var\(--nds-bg\);/)
    // The page grows with its content, so the band stays pinned for the whole scroll.
    expect(css).toMatch(/\.nds-area-frame-sheet \{[^}]*flex: 1 0 auto;[^}]*padding: 0;/)
  })

  it('the dock style is the measured px, or nothing until it is measured', () => {
    expect(sheetDockStyle(null)).toBeUndefined()
    expect(sheetDockStyle(120)).toEqual({ '--nds-grid-sheet-dock': '120px' })
    expect(sheetDockStyle(0)).toEqual({ '--nds-grid-sheet-dock': '0px' })
    // The room under the app's scroll container (the Ask AI strip), for a docked GridCard.
    expect(sheetDockStyle(120, 72)).toEqual({ '--nds-grid-sheet-dock': '120px', '--nds-grid-sheet-dock-end': '72px' })
    expect(sheetDockStyle(null, 72)).toBeUndefined()
  })

  it('stays app-free: no app imports, no router, no auth', () => {
    for (const file of ['./AreaFrame.tsx', './sheetDock.ts']) {
      const source = read(file)
      expect(source).not.toMatch(/from '@\//)
      expect(source).not.toMatch(/next\/navigation|useRouter|useAuth/)
    }
  })
})
