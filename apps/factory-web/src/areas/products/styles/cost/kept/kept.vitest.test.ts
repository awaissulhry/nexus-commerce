import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { demoRecord, demoRows } from '../versions/demo/fixtures'
import { KEPT_SHOWN, keptAnswerOf, keptRowsOf, keptVersionsOf, waitingOf } from './model'
import { KeptCard, type KeptCardModel } from './view/KeptCard'

/**
 * owb-pd-lm6 (S4 look match; prototype cost.js prodCostTab › kept) — "Standard cost, kept" as the prototype's table: the kept versions
 * (with their yes) newest first, each with its parts from its own record (Materials · Work + overhead · Other · Total · Why), the one
 * the orders count with "in use", a version that waits for its yes said in words, and the answer. Made-up data (versions/demo).
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const words = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['products-cost'] ?? {}
const money = (amount: string | null | undefined) => (amount == null ? '—' : `€${amount}`)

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
  it('the price against cost not read: the newest kept version is in use', () => {
    const table = keptRowsOf(rows, {}, null)
    expect(table[0]!.inUse).toBe(true)
    expect(table.filter((row) => row.inUse)).toHaveLength(1)
  })
  it('the answer: version n, the amount, the day — or none kept, the rough standard of its kind', () => {
    expect(keptAnswerOf({ amount: '190', version: 2, keptAt: '2026-11-20T10:00:00Z' }, (amount) => `€${amount}`, () => '20 Nov 2026')).toEqual({ key: 'kept.answer', params: { version: 2, amount: '€190', day: '20 Nov 2026' } })
    expect(keptAnswerOf(null, String, String)).toEqual({ key: 'kept.none' })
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
    rows: keptRowsOf(rows, { [newest.id]: demoRecord(newest) }, null),
    waiting: [4],
    money,
    day: () => '20 Nov 2026',
  }
  it('Version · Kept · By · Materials · Work + overhead · Other · Total · Why; "in use"; the answer; the waiting line', () => {
    const text = textOf(render(createElement(KeptCard, { model })))
    for (const part of ['Standard cost, kept', `The orders count with version ${newest.sheetVersion}: €190.00, kept 20 Nov 2026.`, 'Version', 'Kept', 'By', 'Materials', 'Work + overhead', 'Other', 'Total', 'Why', 'in use', 'Version 4 waits for approval (Finance).']) expect(text, part).toContain(part)
  })
  it('none kept: the answer says the rough standard, no table', () => {
    const html = render(createElement(KeptCard, { model: { ...model, rows: [], waiting: [], answer: { key: 'kept.none' } } }))
    expect(textOf(html)).toContain('No version is kept yet. The orders count with the rough standard of its kind.')
    expect(html).not.toContain('<table')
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
