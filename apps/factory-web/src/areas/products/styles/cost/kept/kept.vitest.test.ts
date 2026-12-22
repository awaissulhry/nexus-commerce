import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { demoRecord, demoRows } from '../versions/demo/fixtures'
import { KEPT_LOG_SHOWN, KEPT_SHOWN, keptAnswerOf, keptLogOf, keptLogRowsOf, keptRowsOf, keptVersionsOf, roughRowOf, waitingOf } from './model'
import type { CostLogLine } from '../now/api'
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
    expect(textOf(html)).toContain('No version is kept yet, and its kind has no rough standard (Products › Product set-up › Kinds of product).')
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

// owr-s4-20b (look round 4 SP-15 g, BUG at 390: "Versio / n 2", "Work + overhead" over "Other", "Total" over the why; prototype
// js/cost.js:85 `vrow` (td.lname, data-l on each figure, td.cwhy), :88 `<table class="lt2 cstk" data-stackw="760">`, js/app.js:328 (stack
// under 760 px of the table's wrap, narrow under 520), css/v2.css:1242-1245 `table.cstk.stack`)
describe('owr-s4-20b — on a phone each kept version is a small card (SP-15 g)', () => {
  const rows = demoRows({ v3: 'approved' })
  const newest = keptVersionsOf(rows)[0]!
  const model: KeptCardModel = {
    state: 'ready',
    answer: { key: 'kept.answer', params: { version: newest.sheetVersion, amount: '€190.00', day: '20 Nov 2026' } },
    rows: keptRowsOf(rows, { [newest.id]: demoRecord(newest) }, { amount: '190.00', version: newest.sheetVersion, keptAt: newest.approvedAt! }),
    waiting: [],
    rough: { amount: '160', kind: 'race suit', inUse: false },
    money,
    day: () => '20 Nov 2026',
  }
  const css = () => readFileSync(join(HERE, '../now/cost.css'), 'utf8')

  it('the table sits in its OWN room (the design measures the table\'s wrap, not the tab); the version cell and the why are marked for the card', () => {
    const html = render(createElement(KeptCard, { model }))
    expect(html).toContain('<div class="fw-ct-scroll fw-ct-keptroom"><table class="fw-ct-table fw-ct-kept"')
    // one version cell per kept version + the rough standard's row, each the card's first line
    expect(html.match(/<td class="fw-ct-vname">/g)).toHaveLength(model.rows.length + 1)
    expect(html.match(/<td class="fw-ct-why">/g)).toHaveLength(model.rows.length + 1)
    // every figure says its label (the card draws it over the figure): Kept · By · Materials · Work + overhead · Other · Total
    for (const label of ['Kept', 'By', 'Materials', 'Work + overhead', 'Other', 'Total']) expect(html.match(new RegExp(`data-label="${label.replace('+', '\\+')}"`, 'g')), label).toHaveLength(model.rows.length + 1)
  })

  it('under 760 px of its room: no head, the table a block, each version ONE grid of three a row (two under 520 px), the version and the why the whole line', () => {
    const sheet = css()
    expect(sheet).toContain('.fw-ct-keptroom {\n  container: fw-ct-kept / inline-size;\n}')
    const stack = sheet.slice(sheet.indexOf('@container fw-ct-kept (max-width: 759px) {'))
    expect(stack.length).toBeGreaterThan(0)
    // the cause of the overlap: grid rows inside a table box — the table and its body are blocks now
    expect(stack).toContain('.fw-ct-table.fw-ct-kept,\n  .fw-ct-table.fw-ct-kept tbody {\n    display: block;\n    width: 100%;\n    min-width: 0;\n  }')
    expect(stack).toContain('.fw-ct-table.fw-ct-kept thead {\n    display: none;\n  }')
    expect(stack).toContain('.fw-ct-table.fw-ct-kept tr {\n    display: grid;\n    grid-template-columns: repeat(3, minmax(0, 1fr));\n    gap: var(--nds-space-8) var(--nds-space-12);\n    padding: var(--nds-space-10) var(--nds-space-4);\n    border-bottom: 1px solid var(--nds-border-subtle);\n  }')
    expect(stack).toContain('.fw-ct-table.fw-ct-kept tr:last-child {\n    border-bottom: 0;\n  }')
    expect(stack).toContain('.fw-ct-table.fw-ct-kept td {\n    display: block;\n    min-width: 0;\n    padding: 0;\n    border: 0;\n    text-align: start;\n    background: transparent;\n  }')
    expect(stack).toContain('.fw-ct-table.fw-ct-kept td.fw-ct-vname,\n  .fw-ct-table.fw-ct-kept td.fw-ct-why {\n    grid-column: 1 / -1;\n  }')
    expect(stack).toContain('.fw-ct-table.fw-ct-kept td:empty {\n    display: none;\n  }')
    // the label over its figure: small, bold, muted (v2.css:1245 `td[data-l]::before{display:block;font-size:11.5px;font-weight:700;color:var(--nds-text-2)}`)
    expect(stack).toContain('.fw-ct-table.fw-ct-kept td[data-label]::before {\n    content: attr(data-label);\n    display: block;\n    margin-bottom: var(--nds-space-2);\n    color: var(--nds-text-2);\n    font-size: var(--nds-font-size-xs);\n    font-weight: var(--nds-font-weight-bold);\n  }')
    // the row in use: tinted, round corners (v2.css:1245 `tr.cbase{border-radius:8px;background:var(--nds-primary-soft)}`)
    expect(stack).toContain('.fw-ct-table.fw-ct-kept .fw-ct-inuse {\n    border-radius: var(--nds-radius-lg);\n    background: var(--nds-primary-soft);\n  }')
    expect(sheet).toContain('@container fw-ct-kept (max-width: 519px) {\n  .fw-ct-table.fw-ct-kept tr {\n    grid-template-columns: repeat(2, minmax(0, 1fr));\n  }\n}')
    // moved: the tab's 560 px 2-column cards of this table are gone (they printed "Versio / n 2")
    expect(sheet).not.toContain('@container fw-ct (max-width: 560px) {\n  .fw-ct-kept {\n    min-width: 0;\n  }')
    // the PC table keeps its columns and its width
    expect(sheet).toContain('.fw-ct-kept {\n  min-width: 46rem;\n}')
    expect(sheet).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i)
  })
})

// owr-s5-f5 (PRODUCTS row 11; prototype cost.js:84 + :88): "The last changes of a price or a rate" under the versions.
describe('owr-s5-f5 row 11 — the last changes of a price or a rate', () => {
  const line = (over: Partial<CostLogLine> & Pick<CostLogLine, 'code'>): CostLogLine => ({ subject: null, from: null, to: null, currency: null, at: '2026-11-20T08:00:00.000Z', source: 'OFFICE', by: 'Olivia Owner', ...over })
  const LINES: CostLogLine[] = [
    line({ code: 'OVERHEAD', from: '60', to: '55', at: '2026-11-25T08:00:00.000Z' }),
    line({ code: 'EFFICIENCY', from: '70', to: '75', at: '2026-11-24T08:00:00.000Z' }),
    line({ code: 'RATE', subject: 'Cutting', from: '0.08', to: '0.085', currency: 'EUR', at: '2026-11-23T08:00:00.000Z' }),
    line({ code: 'OTHER_COST', subject: 'Freight to the port', from: '16', to: null, currency: 'EUR', at: '2026-11-22T08:00:00.000Z', source: 'FLOOR', by: null }),
    line({ code: 'MATERIAL_COST', subject: 'Cowhide 1.2 mm', from: '3.2', to: '3.5', currency: 'EUR', at: '2026-11-21T08:00:00.000Z' }),
    line({ code: 'STANDARD_COST', from: '170', to: '182.4', currency: 'EUR', at: '2026-11-20T08:00:00.000Z', by: null }),
  ]

  it('each line as P: the bold words, from → to (money, a percent, "—" for nothing), who through the allow-list; the newest five', () => {
    const rows = keptLogRowsOf(LINES, 'en')
    expect(rows).toHaveLength(KEPT_LOG_SHOWN)
    expect(rows.map((row) => row.what)).toEqual([
      { key: 'kept.log.code.OVERHEAD' },
      { key: 'kept.log.code.EFFICIENCY' },
      { key: 'kept.log.rate', params: { department: 'Cutting' } },
      { text: 'Freight to the port' },
      { text: 'Cowhide 1.2 mm' },
    ])
    expect(rows[0]!.values).toBe('60 % → 55 %')
    expect(rows[2]!.values).toContain('0.085')
    expect(rows[3]!.values).toMatch(/16.* → —$/)
    expect(rows[3]!.who).toEqual({ key: 'versions.history.who.FLOOR' })
    expect(rows[4]!.who).toEqual({ text: 'Olivia Owner' })
    expect(keptLogRowsOf([line({ code: 'SOMETHING_NEW', to: '1' })], 'en')).toEqual([])
  })

  it('the part follows its read: reading, failed, ready; none asked without the cost grain', () => {
    expect(keptLogOf(null, 'en')).toBeNull()
    expect(keptLogOf({ status: 'loading' }, 'en')).toEqual({ state: 'reading', rows: [] })
    expect(keptLogOf({ status: 'failed' }, 'en')).toEqual({ state: 'failed', rows: [] })
    expect(keptLogOf({ status: 'ready', lines: null }, 'en')).toEqual({ state: 'ready', rows: [] })
  })

  const base: KeptCardModel = { state: 'ready', answer: { key: 'kept.none' }, rows: [], waiting: [], money, day: () => '20 Nov 2026' }
  it('the card draws the small head and the rows under the versions; nothing when there is no line or no log', () => {
    const html = render(createElement(KeptCard, { model: { ...base, log: keptLogOf({ status: 'ready', lines: LINES }, 'en') } }))
    const text = textOf(html)
    expect(text).toContain('The last changes of a price or a rate (only people with the cost right see them)')
    for (const part of ['Overhead', 'Planned efficiency', 'Cutting: one minute', 'Freight to the port', 'Cowhide 1.2 mm', 'Olivia Owner', 'Floor']) expect(text, part).toContain(part)
    expect(text).not.toContain('Standard cost ·')
    expect(textOf(render(createElement(KeptCard, { model: { ...base, log: keptLogOf({ status: 'ready', lines: [] }, 'en') } })))).not.toContain('The last changes')
    expect(textOf(render(createElement(KeptCard, { model: base })))).not.toContain('The last changes')
    expect(textOf(render(createElement(KeptCard, { model: { ...base, log: { state: 'failed', rows: [] } } })))).toContain('The last changes could not be read.')
  })

  it('Italian: the honest head (who has the cost right), the codes', () => {
    const it = words('it')
    expect(it['kept.log.title']).toBe('Le ultime modifiche di un prezzo o di una tariffa (le vedono solo le persone con il diritto sui costi)')
    for (const code of ['MATERIAL_COST', 'STANDARD_COST', 'OTHER_COST', 'RATE', 'EFFICIENCY', 'OVERHEAD']) for (const locale of LOCALES) expect(words(locale)[`kept.log.code.${code}`], `${locale} ${code}`).toBeTruthy()
  })

  it('the page reads it only with the cost grain, again after every write of the tab (`round`)', () => {
    const page = readFileSync(join(HERE, '../page/CostPage.tsx'), 'utf8')
    expect(page).toContain('readCostLog(api, style.id, control.signal)')
    expect(page).toContain('}, [api, style.id, round, model.grains.cost])')
    expect(page).toContain('log: model.grains.cost ? keptLogOf(logRead, locale) : null')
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
