import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../../../../lib/i18n/messages'
import { orderLineSchema } from '../../../api'
import { order } from '../../../_demo/fixtures'
import { ORDER_FLOW_NS } from '../../flow-words'
import { orderMaterialsOf } from '../../lines-table'

/**
 * owr-s2-16b step 2 — look round 2 (LF2/look/S2.md S2-12 Order facts › Material; prototype rec.js:118): the order read carries each line's
 * material and where its price comes from (price holders only), and Order facts' MATERIAL is made of the lines'.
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
      for (const key of ['owr.facts.notDecided']) expect(typeof CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBe('string')
  })
})
