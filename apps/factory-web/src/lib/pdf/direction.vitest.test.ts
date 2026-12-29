import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * A PDF reads the same in every language. A canvas takes the writing direction of the page around it, so on a page in Urdu every letter was
 * drawn beside its place. One rule in the sheet every page loads (shell/base.css) keeps the viewer's canvas left to right; these tests hold
 * the rule, and every place that shows a PDF, to it.
 */

const SRC = fileURLToPath(new URL('../../', import.meta.url))
const read = (path: string): string => readFileSync(join(SRC, path), 'utf8')
const walk = (folder: string): string[] => readdirSync(folder).flatMap((name) => (statSync(join(folder, name)).isDirectory() ? walk(join(folder, name)) : [join(folder, name)]))
const sources = walk(SRC).filter((path) => path.endsWith('.tsx')).map((path) => relative(SRC, path))
const VIEWER = /import \{[^}]*\bPdfViewer\b[^}]*\} from '@nexus\/ui\/components\/PdfViewer\/index'/
const places = sources.filter((path) => VIEWER.test(read(path)))

describe('a PDF on a page that reads right to left', () => {
  it('the sheet of every page keeps the viewer\'s canvas left to right, by the name the viewer gives it', () => {
    expect(read('shell/base.css')).toMatch(/canvas\.nds-pdf-canvas \{\s*direction: ltr;\s*\}/)
    expect(read('app/layout.tsx')).toContain("import '../shell/base.css'")
    const viewer = readFileSync(join(SRC, '../../../packages/ui/src/components/PdfViewer/PdfViewer.tsx'), 'utf8')
    expect(viewer.match(/<canvas/g)).toHaveLength(1)
    expect(viewer).toMatch(/<canvas[^>]*className="nds-pdf-canvas"/)
  })

  it('"fit the width" really fits: the viewer stops at half size, a page on its side is wider than a phone', () => {
    const rule = /\.nds-pdf:has\(> \.nds-pdf-bar \[aria-pressed='true'\]\) canvas\.nds-pdf-canvas \{\s*max-width: 100%;\s*height: auto !important;\s*\}/
    expect(read('shell/base.css')).toMatch(rule)
    // The one pressed button of the viewer's bar is "fit": a zoom of the reader's own is never held.
    const viewer = readFileSync(join(SRC, '../../../packages/ui/src/components/PdfViewer/PdfViewer.tsx'), 'utf8')
    expect(viewer.match(/aria-pressed=/g)).toHaveLength(1)
    expect(viewer).toMatch(/aria-pressed=\{ready\.zoom === 'fit'\}/)
  })

  it('finds the places', () => {
    expect(places.length).toBeGreaterThan(50)
  })

  it.each(places)('%s shows its PDF with that viewer, and turns nothing around it', (path) => {
    const text = read(path)
    expect(text).toContain('<PdfViewer')
    // A canvas of its own would need the rule too.
    expect(text).not.toContain('<canvas')
    expect(text).not.toMatch(/<PdfViewer[^>]*\bdir=/)
  })

  it('no other place draws a canvas into a page', () => {
    expect(sources.filter((path) => /<canvas[\s>]/.test(read(path)))).toEqual([])
  })
})
