import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator } from '../../../lib/i18n/messages'
import { lineNameOf, lineValueOf } from './model'

/**
 * owr-s4-36 (BASE's look round, shot LF2/look/BASE/b42-r19: SEED-ECO-0001's "Change lines" after Submit drew `{"qty":"45.0000"}` in Before /
 * After) — a change line's record, field and values in the page's words, never raw JSON or a code name.
 */
const en = createTranslator('en', CATALOGUE.en['products-changes'] ?? {})
const it_ = createTranslator('it', CATALOGUE.it['products-changes'] ?? {})

describe('owr-s4-36 — a change line in words', () => {
  it('the seed\'s line: {"qty":"45.0000"} → "45", {"qty":"45.5000"} → "45.5" / "45,5"; never a brace, a quote or the padding', () => {
    expect(lineValueOf({ qty: '45.0000' }, 'qty', 'en', en)).toBe('45')
    expect(lineValueOf({ qty: '45.5000' }, 'qty', 'en', en)).toBe('45.5')
    expect(lineValueOf({ qty: '45.5000' }, 'qty', 'it', it_)).toBe('45,5')
    for (const value of [{ qty: '45.0000' }, { qty: '45.5000' }]) expect(lineValueOf(value, 'qty', 'en', en)).not.toMatch(/[{}"]|qty|0000/)
  })

  it('words, numbers, yes / no, nothing; an object of several parts and a list say each part; no unit is made up', () => {
    expect(lineValueOf('Cowhide 1.2 mm', 'item', 'en', en)).toBe('Cowhide 1.2 mm')
    expect(lineValueOf(12.25, null, 'en', en)).toBe('12.25')
    expect(lineValueOf(true, null, 'en', en)).toBe('Yes')
    expect(lineValueOf(false, null, 'it', it_)).toBe('No')
    expect(lineValueOf(null, 'qty', 'en', en)).toBe('—')
    expect(lineValueOf(undefined, 'qty', 'en', en)).toBe('—')
    expect(lineValueOf({}, 'qty', 'en', en)).toBe('—')
    expect(lineValueOf({ qty: '2.0000', uom: 'm²' }, 'qty', 'en', en)).toBe('Quantity 2 · Unit m²')
    expect(lineValueOf({ qty: '2.0000', uom: 'm²' }, 'qty', 'it', it_)).toBe('Quantità 2 · Unità m²')
    expect(lineValueOf(['A', 'B'], null, 'en', en)).toBe('A · B')
    expect(lineValueOf({ partNo: '3' }, 'qty', 'en', en)).toBe('Part no 3')
    expect(lineValueOf({ qty: '45.0000' }, 'qty', 'en', en)).not.toMatch(/piece/)
  })

  it('the record and the field in words: known ones by name, any other split into words — never "BomLine" or "qty"', () => {
    expect(lineNameOf('BomLine', 'records', en)).toBe('Material line')
    expect(lineNameOf('BomLine', 'records', it_)).toBe('Riga di materiale')
    expect(lineNameOf('qty', 'fields', en)).toBe('Quantity')
    expect(lineNameOf('qty', 'fields', it_)).toBe('Quantità')
    expect(lineNameOf('CuttingPlanRow', 'records', en)).toBe('Cutting plan row')
    expect(lineNameOf('scrap_pct_new', 'fields', en)).toBe('Scrap pct new')
  })

  it('the Change tab draws every cell through these (no JSON.stringify left)', () => {
    const tabs = readFileSync(new URL('./record/view/OrderTabs.tsx', import.meta.url), 'utf8')
    expect(tabs).not.toContain('JSON.stringify')
    expect(tabs).toContain("cells: [lineNameOf(line.recordType, 'records', t), line.field ? lineNameOf(line.field, 'fields', t) : '—', lineValueOf(line.before, line.field, locale, t), lineValueOf(line.after, line.field, locale, t), line.note ?? '—']")
  })
})
