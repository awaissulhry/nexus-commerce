import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { demoRecord, demoRows } from '../versions/demo/fixtures'
import { KEPT_SHOWN, keptAnswerOf, keptRowsOf, keptVersionsOf, roughRowOf, waitingOf } from './model'
import { KeptCard, type KeptCardModel } from './view/KeptCard'

/**
 * owb-pd-lm6 (S4 look match; prototype cost.js prodCostTab › kept) — "Standard cost, kept" as the prototype's table: the kept versions
 * (with their yes) newest first, each with its parts from its own record (Materials · Work + overhead · Other · Total · Why), the one
 * the orders count with "in use", a version that waits for its yes said in words, and the answer. Made-up data (versions/demo).
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const words = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['products-cost'] ?? {}
const money = (amount: string | null | undefined) => (amount == null ? '—' : `€${amount}`)
/** owr-s4-20 (main b52628356f red): the answer's sentence as read — `textOf` turns each tag into a space, so `<b>version 3</b>:` read
 * "version 3 :" since owr-s4-14c made its words bold (`**…**`, design cost.js:86-87). The bold itself is pinned in "owr-s4-14c". */
const sentenceOf = (html: string) => textOf(html.replace(/<\/?b>/g, ''))

describe('the kept versions', () => {
  const rows = demoRows({ v3: 'approved' })
  it('only versions with their yes, newest first, at most five', () => {
    const kept = keptVersionsOf(rows)
    expect(kept.length).toBeGreaterThan(0)
    expect(kept.length).toBeLessThanOrEqual(KEPT_SHOWN)
    for (const row of kept) expect(row.approvedAt).not.toBeNull()
    expect(kept.map((row) => row.sheetVersion)).toEqual([...kept.map((row) => row.sheetVersion)].sort((a, b) => b - a))
  })
  it('a read version shows its parts in its base size; one not read yet shows "—" (null), never 0', () => {
    const [newest, older] = keptVersionsOf(rows)
    const table = keptRowsOf(rows, { [newest!.id]: demoRecord(newest!) }, { amount: String(newest!.baseCost), version: newest!.sheetVersion, keptAt: newest!.approvedAt! })
    const first = table.find((row) => row.id === newest!.id)!
    expect(first.materials).not.toBeNull()
    expect(first.workOverhead).not.toBeNull()
    expect(first.inUse).toBe(true)
    if (older) {
      const second = table.find((row) => row.id === older.id)!
      expect(second.materials).toBeNull()
      expect(second.inUse).toBe(false)
    }
  })
  it('owr-s4-11 (bug): no standard in force → no version is "in use" (CostPage passes the newest kept one when the price against cost is not read)', () => {
    const table = keptRowsOf(rows, {}, null)
    expect(table.length).toBeGreaterThan(0)
    expect(table.filter((row) => row.inUse)).toHaveLength(0)
    const [newest] = keptVersionsOf(rows)
    const named = keptRowsOf(rows, {}, { amount: String(newest!.baseCost), version: newest!.sheetVersion, keptAt: newest!.approvedAt! })
    expect(named.filter((row) => row.inUse).map((row) => row.id)).toEqual([newest!.id])
  })
  it('the answer: version n, the amount, the day — or none kept, the rough standard of its kind', () => {
    expect(keptAnswerOf({ amount: '190', version: 2, keptAt: '2026-11-20T10:00:00Z' }, (amount) => `€${amount}`, () => '20 Nov 2026')).toEqual({ key: 'kept.answer', params: { version: 2, amount: '€190', day: '20 Nov 2026' } })
    expect(keptAnswerOf(null, String, String)).toEqual({ key: 'kept.none' })
    // owr-s4-6 (C11; prototype cost.js:87): none kept, the rough standard of its kind with its amount (the kind in small letters).
    expect(keptAnswerOf(null, (amount) => `€${amount}`, String, { amount: '160', kind: 'Race suit' })).toEqual({ key: 'kept.noneRough', params: { kind: 'race suit', amount: '€160' } })
    expect(keptAnswerOf({ amount: '190', version: 2, keptAt: '2026-11-20T10:00:00Z' }, String, String, { amount: '160', kind: 'Race suit' }).key).toBe('kept.answer')
    // owr-s4-11 (bug): kept versions in the table but none in force today — never "No version is kept yet." above them.
    expect(keptAnswerOf(null, String, String, null, 2)).toEqual({ key: 'kept.notInForce' })
    expect(keptAnswerOf(null, (amount) => `€${amount}`, String, { amount: '160', kind: 'Race suit' }, 2)).toEqual({ key: 'kept.notInForceRough', params: { kind: 'race suit', amount: '€160' } })
    for (const locale of LOCALES) for (const key of ['kept.notInForce', 'kept.notInForceRough']) expect(key in (CATALOGUE[locale]['products-cost'] ?? {}), `${locale} ${key}`).toBe(true)
  })
  it('owr-s4-6 (C11): the "Rough standard" row — in use while no version is kept; none typed, no row', () => {
    expect(roughRowOf({ amount: '160', kind: 'Race suit' }, null)).toEqual({ amount: '160', kind: 'race suit', inUse: true })
    expect(roughRowOf({ amount: '160', kind: 'Race suit' }, { amount: '190', version: 2, keptAt: '2026-11-20T10:00:00Z' })).toEqual({ amount: '160', kind: 'race suit', inUse: false })
    expect(roughRowOf(null, null)).toBeNull()
  })
  it('a version sent for approval waits (Keep with four eyes)', () => {
    const waiting = waitingOf(demoRows())
    for (const version of waiting) expect(demoRows().find((row) => row.sheetVersion === version)!.approvedAt).toBeNull()
  })
})

describe('the card draws the prototype\'s table', () => {
  const rows = demoRows({ v3: 'approved' })
  const newest = keptVersionsOf(rows)[0]!
  const model: KeptCardModel = {
    state: 'ready',
    answer: { key: 'kept.answer', params: { version: newest.sheetVersion, amount: '€190.00', day: '20 Nov 2026' } },
    // owr-s4-17 (moved model): the answer says the orders count with the newest kept version, so that version is the one in force (the
    // card's own `kept`). Since owr-s4-11 a table with none in force marks NO row "in use" (prototype js/cost.js:85-87: "in use" is the
    // version the answer names, `last`); the model passed none and still asked for "in use".
    rows: keptRowsOf(rows, { [newest.id]: demoRecord(newest) }, { amount: '190.00', version: newest.sheetVersion, keptAt: newest.approvedAt! }),
    waiting: [4],
    money,
    day: () => '20 Nov 2026',
  }
  it('Version · Kept · By · Materials · Work + overhead · Other · Total · Why; "in use"; the answer; the waiting line', () => {
    const text = sentenceOf(render(createElement(KeptCard, { model })))
    for (const part of ['Standard cost, kept', `The orders count with version ${newest.sheetVersion}: €190.00, kept 20 Nov 2026.`, 'Version', 'Kept', 'By', 'Materials', 'Work + overhead', 'Other', 'Total', 'Why', 'in use', 'Version 4 waits for approval (Finance).']) expect(text, part).toContain(part)
  })
  // owr-s4-6 (C11): moved — none kept and no rough standard says so honestly (no table); with a rough standard its row is "in use".
  it('none kept and no rough standard: the answer says so, no table', () => {
    const html = render(createElement(KeptCard, { model: { ...model, rows: [], waiting: [], answer: { key: 'kept.none' } } }))
    expect(textOf(html)).toContain('No version is kept yet, and its kind has no rough standard (Products › Settings › Types).')
    expect(html).not.toContain('<table')
  })
  it('none kept with a rough standard: "…the rough standard of a race suit: €160.00." and the row "Rough standard · in use"', () => {
    const html = render(createElement(KeptCard, { model: { ...model, rows: [], waiting: [], answer: { key: 'kept.noneRough', params: { kind: 'race suit', amount: '€160.00' } }, rough: { amount: '160', kind: 'race suit', inUse: true } } }))
    const text = sentenceOf(html)
    expect(text).toContain('No version is kept yet. The orders count with the rough standard of a race suit: €160.00.')
    for (const part of ['Rough standard', 'in use', 'the rough standard of a race suit']) expect(text, part).toContain(part)
    expect(html).toContain('<table')
  })
})

// owr-s4-14c (look round 2 SP-16; prototype js/cost.js:86-87 `sec({ icon:'history', tone:'emerald', n, info, answer })`)
describe('owr-s4-14c — the card\'s head as the design', () => {
  const rows = demoRows({ v3: 'approved' })
  const newest = keptVersionsOf(rows)[0]!
  const base: KeptCardModel = { state: 'ready', answer: { key: 'kept.answer', params: { version: newest.sheetVersion, amount: '€190.00', day: '20 Nov 2026' } }, rows: keptRowsOf(rows, { [newest.id]: demoRecord(newest) }, null), waiting: [], money, day: () => '20 Nov 2026' }
  it('the emerald history tile, the count of kept versions, the ⓘ; the answer the first line with its bold words — no subtitle', () => {
    const html = render(createElement(KeptCard, { model: base }))
    expect(html).toContain('fw-sec-tile fw-sec-tone-emerald')
    expect(html).toContain('lucide-history')
    expect(html).toMatch(/<span class="fw-sec-n">\d+<\/span>/)
    expect(html).toContain(`<b>version ${newest.sheetVersion}</b>`)
    expect(html).toContain('fw-pt-answer is-lead')
    expect(html).not.toContain('nds-card-head')
    const rough = render(createElement(KeptCard, { model: { ...base, rows: [], answer: { key: 'kept.noneRough', params: { kind: 'race suit', amount: '€160.00' } }, rough: { amount: '160', kind: 'race suit', inUse: true } } }))
    expect(rough).toContain('<b>rough standard of a race suit: €160.00</b>')
    for (const locale of LOCALES) expect(words(locale)['kept.info'], locale).toBeTruthy()
  })
})

describe('words', () => {
  it('every key the kept table names exists in both languages', () => {
    const sources = ['model.ts', 'view/KeptCard.tsx'].map((file) => readFileSync(join(HERE, file), 'utf8')).join('\n')
    const keys = [...new Set([...sources.matchAll(/['"`](kept\.[A-Za-z_.]+[A-Za-z_])['"`]/g)].map((match) => match[1]!))]
    expect(keys.length).toBeGreaterThan(12)
    for (const locale of LOCALES) expect(keys.filter((key) => !(key in words(locale))), locale).toEqual([])
  })
})
