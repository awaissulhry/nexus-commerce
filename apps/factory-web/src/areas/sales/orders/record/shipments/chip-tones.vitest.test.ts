import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FileText, Package } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { I18nProvider, ReaderProvider } from '../../../../../lib/i18n/provider'
import { StateChip } from '../../../../../lib/order-cells/view/StateChip'
import { PART_LOOK } from './look'

/**
 * owr-s3-20 (look re-shoot 7, R7-3 = row W2-3; prototype ship.js:20 SH_STATE, :26 whereChip, rec.js:30 qline, v2.css:73-74) — the
 * order's Shipments tab: "Packed" is the design's violet line chip (on a shipment's line and in the piece table) and "On a draft
 * shipment" its purple one. The chip is S2's StateChip, used as it is; the tone is S3's wrapper + its rules in shipments.css.
 * Written, not run by the builder (the lead runs the checks).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const css = source('./view/shipments.css')
const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
const draw = (tone: 'violet' | 'purple', words: string, mark: typeof Package) =>
  renderToStaticMarkup(
    createElement(
      I18nProvider,
      { locale: 'en', messages: {} },
      createElement(ReaderProvider, { reader: 'office' }, createElement('span', { className: `fw-os-tchip is-${tone}` }, createElement(StateChip, { chip: { words, tone: 'neutral', mark, line: true } }))),
    ),
  )

describe('owr-s3-20 R7-3 (ship.js:20, :26): "Packed" is violet and "On a draft shipment" purple — a line chip of the design\'s tone', () => {
  it('a shipment\'s line: a PACKED shipment\'s chip stands in the violet wrapper; Draft, Returned and Cancelled keep their own chip', () => {
    const line = source('./view/ShipmentLine.tsx')
    expect(line).toContain("<span className={line.status === 'PACKED' ? 'fw-os-tchip is-violet' : 'fw-os-tchip'}")
    expect(line).toContain("<StateChip chip={{ words: s(`status.${line.status}`), tone: line.status === 'RETURNED' ? 'warning' : 'neutral', mark: line.status === 'PACKED' ? Package : line.status === 'RETURNED' ? Undo2 : line.status === 'CANCELLED' ? XCircle : FileText, line: true }} />\n      </span>")
    expect(line).not.toContain("line.status === 'PACKED' ? 'info'")
    expect(line.match(/fw-os-tchip is-violet/g)).toHaveLength(1)
    // a shipment that left wears the order's life chip, as before (S2's lives): no wrapper
    expect(line).toContain("<StateChip life={line.atWarehouse ? 'AT_OUR_WAREHOUSE' : 'SHIPPED'} />")
    expect(line).toContain('<StateChip life="DELIVERED" />')
  })

  it('the piece table: Packed (and a shipment not packed yet, the bar\'s violet too) in the violet wrapper, On a draft shipment in the purple one', () => {
    const where = source('./view/WhereSection.tsx')
    expect(where).toContain("if (part === 'packed' || part === 'planned') return <span className=\"fw-os-tchip is-violet\"><StateChip chip={{ words: partWord(part), tone: 'neutral', mark: Package, line: true }} /></span>")
    expect(where).toContain("if (part === 'draft') return <span className=\"fw-os-tchip is-purple\"><StateChip chip={{ words: partWord(part), tone: 'neutral', mark: FileText, line: true }} /></span>")
    expect(where).not.toContain("tone: 'info', mark: Package")
    // the other places keep their chip: the order's lives, the yellow "came back", the grey ones
    expect(where).toContain('if (part === \'ready\') return <StateChip life="READY_TO_SHIP" />')
    expect(where).toContain("if (part === 'back') return <StateChip chip={{ words: partWord(part), tone: 'warning', mark: Undo2, line: true }} />")
    expect(where.match(/fw-os-tchip/g)).toHaveLength(2)
  })

  it('ONE tone per place: the chip\'s tone is the bar\'s and the legend dot\'s (look.ts PART_LOOK)', () => {
    expect(PART_LOOK.packed.tone).toBe('violet')
    expect(PART_LOOK.planned.tone).toBe('violet')
    expect(PART_LOOK.draft.tone).toBe('purple')
  })

  it('v2.css:73-74 `.chip.line` — the surface, the tone\'s line, the words in its text step, the icon in its solid step; the wrapper draws no box', () => {
    expect(bare).toContain('.fw-os-tchip { display: contents; }')
    for (const tone of ['violet', 'purple']) {
      expect(bare, tone).toContain(`.fw-os-tchip.is-${tone} > .nds-pill.fw-sheet-st.is-line { color: var(--nds-grid-tone-${tone}-fg); background: var(--nds-surface); box-shadow: inset 0 0 0 1px var(--nds-grid-tone-${tone}-rule); }`)
      expect(bare, tone).toContain(`.fw-os-tchip.is-${tone} > .nds-pill.fw-sheet-st.is-line > svg { color: var(--nds-grid-tone-${tone}-solid); }`)
    }
    // only these two tones; tokens only (light and dark come from them)
    expect(bare.match(/\.fw-os-tchip\.is-[a-z]+/g)?.every((rule) => rule === '.fw-os-tchip.is-violet' || rule === '.fw-os-tchip.is-purple')).toBe(true)
    expect(bare).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
  })

  it('the rules reach S2\'s chip as it is drawn today: a line chip is `nds-pill … fw-sheet-st is-line`, a direct child of the wrapper, its icon a direct child of the chip', () => {
    const packed = draw('violet', 'Packed', Package)
    expect(packed).toMatch(/^<span class="fw-os-tchip is-violet"><span class="nds-pill neutral fw-sheet-st is-line"><svg /)
    expect(packed).toContain('>Packed</span></span></span>')
    const draft = draw('purple', 'On a draft shipment', FileText)
    expect(draft).toMatch(/^<span class="fw-os-tchip is-purple"><span class="nds-pill neutral fw-sheet-st is-line"><svg /)
    expect(draft).toContain('>On a draft shipment</span></span></span>')
    // the tab loads the sheet that holds the rules
    expect(source('../view/ShipmentsTab.tsx')).toContain("import '../shipments/view/shipments.css'")
  })
})
