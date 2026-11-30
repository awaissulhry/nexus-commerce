import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'
import { orderLineSchema } from '../../../api'
import { order } from '../../../_demo/fixtures'
import { ORDER_FLOW_NS } from '../../flow-words'
import { EMPTY_DRAFT } from '../../lines-draft'
import { columnsOf, orderMaterialsOf, styleCardsOf } from '../../lines-table'

/**
 * owr-s2-16b step 2 — look round 2 (LF2/look/S2.md S2-13 Lines, S2-12 Order facts › Material) on the office order, as the design (prototype
 * rec.js:376-378 linesTab, :118 Order facts): one card per product AND material (its head names the material, or "Material: not decided"),
 * a Material column after Pieces, the "agreed" / "by hand" tag beside the unit price (the server's price source, price holders only), and
 * Order facts' MATERIAL from the lines. Written; run by the lead rule (heavy.sh, the changed area).
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const KANGAROO = { valueId: 'mat-kangaroo', name: 'Kangaroo' }
const COWHIDE = { valueId: 'mat-cowhide', name: 'Cowhide' }

const withLines = (materials: (typeof KANGAROO | null | undefined)[]) => {
  const base = order('CONFIRMED')
  const first = base.lines.find((line) => line.kind !== 'FEE')!
  return { ...base, lines: materials.map((material, at) => ({ ...first, id: `line-${at}`, seq: at + 1, ...(material !== undefined ? { material } : {}) })) }
}

describe('the read: material and price source reach the page (absent in an older answer)', () => {
  it('the line schema keeps material and priceSource; an older answer (neither) parses; a list price is null, never a word', () => {
    const { material, priceSource } = orderLineSchema.shape
    expect(material.parse(KANGAROO)).toEqual(KANGAROO)
    expect(material.parse(null)).toBeNull()
    expect(material.parse(undefined)).toBeUndefined()
    expect(priceSource.parse('AGREED')).toBe('AGREED')
    expect(priceSource.parse('HAND')).toBe('HAND')
    expect(priceSource.parse(null)).toBeNull()
    expect(priceSource.parse(undefined)).toBeUndefined()
    expect(() => priceSource.parse('LIST')).toThrow()
  })
})

describe('one card per product and material (prototype rec.js linesTab groups by kind | leather)', () => {
  it('byMaterial: two materials of one style are two cards, each with its own key and material; a not decided line its own card', () => {
    const cards = styleCardsOf(withLines([KANGAROO, COWHIDE, KANGAROO, null]), EMPTY_DRAFT, {}, { byMaterial: true })
    expect(cards.map((card) => card.material)).toEqual([KANGAROO, COWHIDE, null])
    expect(cards.map((card) => card.rows.map((row) => row.key))).toEqual([['line-0', 'line-2'], ['line-1'], ['line-3']])
    expect(new Set(cards.map((card) => card.key)).size).toBe(3)
    expect(new Set(cards.map((card) => card.styleId)).size).toBe(1)
  })
  it('without byMaterial (no flow) or with an older answer (no material): one card per style, as before', () => {
    expect(styleCardsOf(withLines([KANGAROO, COWHIDE]), EMPTY_DRAFT).length).toBe(1)
    const old = styleCardsOf(withLines([undefined, undefined]), EMPTY_DRAFT, {}, { byMaterial: true })
    expect(old.length).toBe(1)
    expect(old[0]!.material).toBeUndefined()
    expect(old[0]!.key).toBe(old[0]!.styleId)
  })
  it('the Lines tab groups by material only on the design face, and keys each card by its own key', () => {
    const tab = read('../LinesTab.tsx')
    expect(tab).toContain('styleCardsOf(order, draft, styles, { byMaterial: !!model.flow })')
    expect(tab).toContain('<StyleTable key={card.key} card={card}')
  })
})

describe('the Material column and the price tag (prototype rec.js:378)', () => {
  const reader = { writes: false, prices: true, salesHint: false, moves: false }
  it('Material stands after Pieces, only when asked (the design face)', () => {
    expect(columnsOf(reader, ['50'], false, true, true).map((column) => column.key)).toEqual(['colour', 'sizes', 'pieces', 'material', 'unitPrice', 'lineTotal'])
    expect(columnsOf(reader, ['50'], false, true).map((column) => column.key)).not.toContain('material')
    // money wall: Sales sees Material, never a price column
    expect(columnsOf({ ...reader, prices: false }, ['50'], false, true, true).map((column) => column.key)).toEqual(['colour', 'sizes', 'pieces', 'material'])
  })
  it('the card: the material tag or "Material: not decided"; the cell: the name or "Not decided yet"; the tag only on a saved, untyped price', () => {
    const table = read('./StyleTable.tsx')
    expect(table).toContain('columnsOf(reader, card.sizes, ctx.readyBy, oneSizes, !!model.flow')
    expect(table).toContain('<span className="fw-lt-szb">{card.material.name}</span>')
    expect(table).toContain("f('owr.lines.notDecidedFlag')")
    // owr-s2-30 (look round 5 S2-13, the pin moved): on the design face the tag stands before the price on its line; elsewhere under it.
    expect(table).toContain('{ctx.model.flow && line && !changed && line.priceSource ? <PriceSourceTag source={line.priceSource} inline /> : null}')
    expect(table).toContain('{!ctx.model.flow && line && !changed && line.priceSource ? <PriceSourceTag source={line.priceSource} /> : null}')
    expect(read('./lines.css')).toContain('.fw-lt-szb {')
  })
})

describe('Order facts › MATERIAL (prototype rec.js:118)', () => {
  it('each material once in the lines\' order, null for not decided, charges left out; an older answer: none', () => {
    expect(orderMaterialsOf(withLines([KANGAROO, COWHIDE, KANGAROO, null]))).toEqual(['Kangaroo', 'Cowhide', null])
    expect(orderMaterialsOf(withLines([undefined]))).toEqual([])
    const fee = withLines([KANGAROO])
    expect(orderMaterialsOf({ lines: [...fee.lines, { ...fee.lines[0]!, id: 'fee', kind: 'FEE', material: COWHIDE }] })).toEqual(['Kangaroo'])
  })
  it('the card says them joined, "Not decided yet" for none, "—" for an older answer', () => {
    expect(read('../overview/FactsCard.tsx')).toContain("materials.length > 0 ? materials.map((name) => name ?? f('owr.facts.notDecided')).join(' · ') : '—'")
  })
})

describe('words in en AND it', () => {
  it('every new key', () => {
    for (const locale of ['en', 'it'] as const)
      for (const key of ['owr.lines.material', 'owr.lines.notDecided', 'owr.lines.notDecidedFlag', 'owr.lines.agreed', 'owr.lines.byHand', 'owr.facts.notDecided']) expect(typeof CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBe('string')
  })
})
