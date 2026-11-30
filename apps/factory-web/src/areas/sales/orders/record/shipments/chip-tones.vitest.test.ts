import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FileText, Package } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { I18nProvider, ReaderProvider } from '../../../../../lib/i18n/provider'
import { GRID_CHIP_TONES, type StateChipModel } from '../../../../../lib/order-cells/model'
import { StateChip } from '../../../../../lib/order-cells/view/StateChip'
import { PART_LOOK } from './look'

/**
 * owr-s3-20 (look re-shoot 7, R7-3 = row W2-3; prototype ship.js:20 SH_STATE, :26 whereChip, rec.js:30 qline, v2.css:73-74) — a state
 * only a shipment has wears the design's tone: "Packed" is the violet line chip (a shipment's line and the piece table of the order's
 * Shipments tab, a shipment's row on Shipping › Ready to ship) and "On a draft shipment" the purple one. Round 2 (S2's yes, the
 * lead's decision): the two tones are tones of the shared state chip itself (lib/order-cells) — the callers ask them through the
 * chip's own `tone`, and no page writes a rule for the chip. Written, not run by the builder (the lead runs the checks).
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const draw = (chip: StateChipModel) => renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: {} }, createElement(ReaderProvider, { reader: 'office' }, createElement(StateChip, { chip }))))

describe('owr-s3-20 R7-3 (ship.js:20, :26): "Packed" is violet and "On a draft shipment" purple — through the state chip\'s own tone', () => {
  it('a shipment\'s line: a PACKED shipment asks `violet`; Returned keeps the warning tone, Draft and Cancelled the neutral one', () => {
    const line = source('./view/ShipmentLine.tsx')
    expect(line).toContain("<StateChip chip={{ words: s(`status.${line.status}`), tone: line.status === 'PACKED' ? 'violet'")
    expect(line).toContain(": line.status === 'RETURNED' ? 'warning' : 'neutral', mark: line.status === 'PACKED' ? Package : line.status === 'RETURNED' ? Undo2 : line.status === 'CANCELLED' ? XCircle : FileText, line: true }} />")
    expect(line).not.toContain("line.status === 'PACKED' ? 'info'")
    expect(line.match(/'violet'/g)).toHaveLength(1)
    // a shipment that left wears the order's life chip, as before
    expect(line).toContain("<StateChip life={line.atWarehouse ? 'AT_OUR_WAREHOUSE' : 'SHIPPED'} />")
    expect(line).toContain('<StateChip life="DELIVERED" />')
  })

  it('the piece table: Packed (and a shipment not packed yet, the bar\'s violet too) asks `violet`, On a draft shipment `purple`', () => {
    const where = source('./view/WhereSection.tsx')
    expect(where).toContain("if (part === 'packed' || part === 'planned') return <StateChip chip={{ words: partWord(part), tone: 'violet', mark: Package, line: true }} />")
    expect(where).toContain("if (part === 'draft') return <StateChip chip={{ words: partWord(part), tone: 'purple', mark: FileText, line: true }} />")
    expect(where).not.toContain("tone: 'info', mark: Package")
    // the other places keep their chip: the order's lives, the yellow "came back", the grey ones
    expect(where).toContain('if (part === \'ready\') return <StateChip life="READY_TO_SHIP" />')
    expect(where).toContain("if (part === 'back') return <StateChip chip={{ words: partWord(part), tone: 'warning', mark: Undo2, line: true }} />")
    expect(where).toContain("return <StateChip chip={{ words: partWord(part), tone: 'neutral', mark: CircleSlash, line: true }} />")
  })

  it('Shipping › Ready to ship (ship.js:207 → :140 shRow → :29 shChip): a packed shipment\'s row asks the same `violet`', () => {
    const ready = source('../../../../warehouse/ready-to-ship/view/ReadyToShipView.tsx')
    expect(ready).toContain("return <StateChip chip={{ words: s(`status.${status}`), tone: status === 'PACKED' ? 'violet' : 'neutral', mark, line: true }} />")
    expect(ready).not.toContain("status === 'PACKED' ? 'info'")
  })

  it('ONE tone per place: the chip\'s tone is the bar\'s and the legend dot\'s (look.ts PART_LOOK), and both are tones the chip knows', () => {
    expect(PART_LOOK.packed.tone).toBe('violet')
    expect(PART_LOOK.planned.tone).toBe('violet')
    expect(PART_LOOK.draft.tone).toBe('purple')
    expect([...GRID_CHIP_TONES]).toEqual(['violet', 'purple'])
  })

  it('no wrapper and no page rule: the three views draw the chip bare, and the tab\'s sheet writes nothing for it', () => {
    for (const file of ['./view/ShipmentLine.tsx', './view/WhereSection.tsx', '../../../../warehouse/ready-to-ship/view/ReadyToShipView.tsx']) {
      const text = source(file)
      expect(text, file).not.toContain('fw-os-tchip')
      expect(text, file).not.toMatch(/<span[^>]*>\s*<StateChip /)
    }
    for (const sheet of ['./view/shipments.css', '../../../../warehouse/ready-to-ship/ready-to-ship.css']) {
      const css = source(sheet)
      expect(css, sheet).not.toContain('fw-os-tchip')
      expect(css, sheet).not.toContain('fw-sheet-st')
      expect(css, sheet).not.toContain('.nds-pill')
    }
  })

  it('as drawn, with the models these views pass: the chip names its tone itself', () => {
    const packed = draw({ words: 'Packed', tone: 'violet', mark: Package, line: true })
    expect(packed).toMatch(/^<span class="nds-pill neutral fw-sheet-st is-line is-violet"><svg /)
    expect(packed).toContain('>Packed</span></span>')
    const onDraft = draw({ words: 'On a draft shipment', tone: 'purple', mark: FileText, line: true })
    expect(onDraft).toMatch(/^<span class="nds-pill neutral fw-sheet-st is-line is-purple"><svg /)
    expect(onDraft).toContain('>On a draft shipment</span></span>')
    // a Draft shipment's chip is as it was
    expect(draw({ words: 'Draft', tone: 'neutral', mark: FileText, line: true })).toMatch(/^<span class="nds-pill neutral fw-sheet-st is-line"><svg /)
  })
})
