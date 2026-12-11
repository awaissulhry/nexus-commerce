/**
 * Outbound › FBA automation › SKU settings — the pure part (boards F03FbaSkuSettings, F04FbaCalculator): the address,
 * the rows, the CSV, the calculator's steps from the read (the shared R-14 maths, imported) and the held reasons.
 */
import { describe, expect, it } from 'vitest'

import { FBA_SEND_DEFAULTS, fbaSendQty, type FbaSendQtyInput, type FbaSendSettings } from '@nexus/shared/fba-send-qty'

import type { FbaSkuAnswer, FbaSkuRow } from '../fbaAutoModel'
import {
  HELD, KEY_HINTS, SKUS_PATH, calcHref, marketToRead, calcInputs, calcView, caseText, countText, editLabel, footText, parseSkusParams, selectedText,
  calcTitle, skuSettingRows, skusCsv, skusRead, unknownSku, useLabel, withSkusParams,
} from './fbaSkusModel'

const settings: FbaSendSettings = { ...FBA_SEND_DEFAULTS }
const OPTS = { now: Date.parse('2026-12-11T09:00:00Z'), timeZone: 'UTC' }

/** A row as the server makes it (fba-send-qty.service `FbaSendQtyRow`): the shared maths on these numbers, and its inputs. */
function row(sku: string, over: Partial<FbaSendQtyInput> = {}, extra: Partial<FbaSkuRow> = {}): FbaSkuRow {
  const input: FbaSendQtyInput = {
    fbaAvailable: 10, amazonInTransit: 4, amazonInTransitStale: false, markedShipped: 6, inOpenPlans: 5, inDrafts: 3, speed: 2,
    ownChannelsPerDay: 1, fromAvailable: 500, inOpenDraftsFromHere: 3, freeSealed: [{ unitsPerCase: 6, cases: 2 }, { unitsPerCase: 12, cases: 4 }],
    soldFbaAndFbm: false, settings, ...over,
  }
  const result = fbaSendQty(input)
  return {
    ...result, productId: `p-${sku}`, sku, name: `${sku} name`, amazonSays: { qty: 40, market: 'IT', daysOfSupply: 12, asOf: '2026-12-10' },
    sendQty: result.ours?.units ?? null,
    ...({ amazonInTransit: input.amazonInTransit, markedShipped: input.markedShipped, fromAvailable: input.fromAvailable, fromFreeSealed: input.freeSealed, inOpenDraftsFromHere: input.inOpenDraftsFromHere, ownChannelsPerDay: input.ownChannelsPerDay } as object),
    ...extra,
  } as FbaSkuRow
}

const answer = (rows: FbaSkuRow[], over: Partial<FbaSkuAnswer> = {}): FbaSkuAnswer => ({
  from: { id: 'w1', code: 'IT-MAIN' }, market: 'IT', pool: { locationId: 'l1', code: 'AMAZON-EU-FBA', markets: ['IT', 'DE'] },
  settings, settingsSource: 'DEFAULTS', speedWindowDays: 30, generatedAt: '2026-12-11T08:45:00Z', truncated: false, rows, ...over,
})

describe('the address', () => {
  it('reads ?q=&calc=&market=; a bad market falls back; the SKU is kept as typed', () => {
    expect(parseSkusParams('')).toEqual({ q: '', calc: null, market: null })
    expect(parseSkusParams('q=%20vest%20&calc=AIREON-VEST-YEL-L&market=de')).toEqual({ q: 'vest', calc: 'AIREON-VEST-YEL-L', market: 'DE' })
    expect(parseSkusParams('calc=&market=Germany')).toEqual({ q: '', calc: null, market: null })
  })

  it('a change keeps the other keys; closing drops calc', () => {
    expect(withSkusParams('q=vest', { calc: 'A-1' })).toBe('?q=vest&calc=A-1')
    expect(withSkusParams('q=vest&calc=A-1', { calc: null })).toBe('?q=vest')
    expect(withSkusParams('calc=A-1', { calc: null })).toBe('')
    expect(withSkusParams('', { q: '  x ' })).toBe('?q=x')
  })

  it('the page is the FBA automation row\'s /skus; the home links the calculator by SKU', () => {
    expect(SKUS_PATH).toBe('/fulfillment/outbound/fba/automation/skus')
    expect(calcHref('A B/1')).toBe('/fulfillment/outbound/fba/automation/skus?calc=A%20B%2F1')
    expect(calcHref('A-1', 'de')).toBe('/fulfillment/outbound/fba/automation/skus?calc=A-1&market=DE')
    expect(calcHref('A-1', 'Germany')).toBe('/fulfillment/outbound/fba/automation/skus?calc=A-1')
    expect(skusRead(null)).toBe('/api/fulfillment/replenishment/fba')
    expect(skusRead('DE')).toBe('/api/fulfillment/replenishment/fba?market=DE')
  })
})

describe('the market read', () => {
  it('a ?market= the pool does not serve is ignored once the pool is known', () => {
    expect(marketToRead('DE', null)).toBe('DE')
    expect(marketToRead('DE', ['IT', 'DE'])).toBe('DE')
    expect(marketToRead('US', ['IT', 'DE'])).toBeNull()
    expect(marketToRead(null, ['IT'])).toBeNull()
  })
})

describe('the rows', () => {
  it('every FBA SKU, live numbers from the read; the search keeps SKU or name', () => {
    const a = answer([row('AIREON-VEST-YEL-L'), row('GALE-JKT-M', { fbaAvailable: 400 })])
    const rows = skuSettingRows(a, '')
    expect(rows.map((r) => r.sku)).toEqual(['AIREON-VEST-YEL-L', 'GALE-JKT-M'])
    const [vest, jacket] = rows
    expect(vest).toMatchObject({
      available: '10', inTransit: '6', inTransitSub: '', open: '8', openSub: 'plan 5 + draft 3', speed: '2.0', amazonSays: '40',
      ours: '78', oursSub: 'due', cover: '8 d', bandWord: 'High', coverTone: 'warning', caseText: '12 / 6 per case · 6 sealed free',
      calcHref: '/fulfillment/outbound/fba/automation/skus?calc=AIREON-VEST-YEL-L',
    })
    expect(jacket).toMatchObject({ ours: '0', oursSub: 'nothing needed', bandWord: 'OK' })
    expect(skuSettingRows(a, 'gale').map((r) => r.sku)).toEqual(['GALE-JKT-M'])
    expect(skuSettingRows(a, 'YEL-L NAME').map((r) => r.sku)).toEqual(['AIREON-VEST-YEL-L'])
  })

  it('the product thumbnail; none → null (the DS Thumbnail\'s empty box)', () => {
    const [a, b] = skuSettingRows(answer([row('A', {}, { thumbnailUrl: 'https://cdn.example/a.jpg' }), row('B', {}, { thumbnailUrl: null })]), '')
    expect([a.image, b.image]).toEqual(['https://cdn.example/a.jpg', null])
  })

  it('the calculator names the FBA stock read, never the request\'s time as one', () => {
    const r = row('AIREON-VEST-YEL-L')
    const sync = { lastRunAt: '2026-12-11T05:45:00Z', finishedAt: '2026-12-11T05:46:00Z', status: 'SUCCESS' as const, failed: false, errorCount: 0, fetched: 9, errorMessage: null }
    const ok = calcView(r, answer([r], { fbaSync: sync }), OPTS)
    expect(ok.steps.find((s) => s.label === 'FBA available')?.equation).toBe('AMAZON-EU-FBA pool, FBA stock read today 05:45')
    expect(ok.when).toBe('Now, with today’s open plans and drafts counted · worked out Today 08:45 · FBA stock read today 05:45')
    const failed = calcView(r, answer([r], { fbaSync: { ...sync, failed: true, status: 'FAILED' } }), OPTS)
    expect(failed.steps.find((s) => s.label === 'FBA available')?.equation).toBe('AMAZON-EU-FBA pool, FBA stock read failed at today 05:45')
  })

  it('a stale SKU is skipped with its reason; no sales has no cover', () => {
    const [stale, still] = skuSettingRows(answer([row('S', { amazonInTransitStale: true }), row('Z', { speed: 0 })]), '')
    expect(stale).toMatchObject({ ours: '—', oursSub: 'skipped', inTransitSub: 'stale, not counted' })
    expect(stale.why).toMatch(/older than 48 h/)
    // Amazon's fresh rows above the units marked shipped: only part of it is stale.
    const [partly] = skuSettingRows(answer([row('P', { amazonInTransitStale: true, amazonInTransit: 9, markedShipped: 2 })]), '')
    expect(partly.inTransitSub).toBe('partly stale')
    expect(still).toMatchObject({ cover: '—', bandWord: 'No Amazon sales', speed: '—' })
  })

  it('case size: sealed cases free at the From warehouse, or a warning', () => {
    expect(caseText([])).toEqual({ text: 'No sealed case free', tone: 'warning' })
    expect(caseText([{ unitsPerCase: 12, cases: 1 }]).text).toBe('12 per case · 1 sealed free')
  })

  it('an answer without the inputs still reads (older server)', () => {
    const bare = { ...row('B') } as Record<string, unknown>
    for (const k of ['amazonInTransit', 'markedShipped', 'fromAvailable', 'fromFreeSealed', 'inOpenDraftsFromHere', 'ownChannelsPerDay']) delete bare[k]
    expect(calcInputs(bare as unknown as FbaSkuRow)).toEqual({ amazonInTransit: null, markedShipped: null, fromAvailable: null, fromFreeSealed: [], inOpenDraftsFromHere: null, ownChannelsPerDay: null })
    const v = calcView(bare as unknown as FbaSkuRow, answer([]), OPTS)
    expect(v.fromAvailable).toBe('—')
    expect(v.steps[2].equation).toBe('Shipped + receiving at Amazon')
  })

  it('counts, ticks and the foot', () => {
    expect(countText(1)).toBe('1 FBA SKU')
    expect(selectedText(2, 14)).toBe('Selected 2 of 14 FBA SKUs')
    expect(editLabel(2)).toBe('Edit 2…')
    expect(footText(answer([]))).toBe('AMAZON-EU-FBA pool · Ours = the shared send-quantity maths, now')
    expect(footText(answer([], { truncated: true }))).toMatch(/first 2,000/)
  })

  it('the CSV: a text cell a spreadsheet would run gets a leading \'; a CR is quoted', () => {
    const csv = skusCsv(skuSettingRows(answer([row('=HYPERLINK("x")', {}, { name: '@SUM(A1)' }), row('-1A', {}, { name: 'a\rb' })]), ''))
    const [, one, two] = csv.split('\n')
    expect(one.startsWith(`"'=HYPERLINK(""x"")",'@SUM(A1),`)).toBe(true)
    expect(two.startsWith(`'-1A,"a\rb",`)).toBe(true)
  })

  it('the CSV: a header, one line per row, quotes where needed, plain numbers', () => {
    const csv = skusCsv(skuSettingRows(answer([row('A,1', { fbaAvailable: 1234 })]), ''))
    const [head, line] = csv.split('\n')
    expect(head).toBe('SKU,Name,Case size,FBA available,FBA in transit,In open plans / drafts,Amazon sales a day,Amazon says,Ours,FBA cover,Band')
    expect(line).toContain('"A,1","A,1 name",12 / 6 per case · 6 sealed free,1234,6,8,2.0,40,')
  })
})

describe('the calculator (F04): the R-14 maths step by step from the read', () => {
  const r = row('AIREON-VEST-YEL-L')
  const v = calcView(r, answer([r]), OPTS)

  it('twelve steps, the server\'s numbers in the results', () => {
    expect(v.steps.map((s) => s.label)).toEqual([
      'Amazon sales a day', 'FBA available', 'FBA in transit', 'FBA cover', 'Trigger', 'Days to cover', 'Target at Amazon',
      'In open plans / drafts', 'Need', 'Warehouse free', 'Caps', 'Pack · Case + loose',
    ])
    const res = Object.fromEntries(v.steps.map((s) => [s.label, s.result]))
    expect(res).toMatchObject({
      'Amazon sales a day': '2.0', 'FBA available': '10', 'FBA in transit': '6', 'FBA cover': '8 d · High', Trigger: '—',
      'Days to cover': '51 d', 'Target at Amazon': '102', 'In open plans / drafts': '8', Need: '78', 'Warehouse free': '483',
      Caps: '78', 'Pack · Case + loose': '78',
    })
    expect(r.need).toBe(78)
    expect(r.warehouseFree).toBe(483)
  })

  it('the equations name every input', () => {
    const eq = Object.fromEntries(v.steps.map((s) => [s.label, s.equation]))
    expect(eq['Amazon sales a day']).toBe('60 Amazon FBA units in 30 days, all pool markets (IT, DE) ÷ 30')
    // The request's time (08:45) is not when Amazon's stock was read. No run on record, but FBA numbers there (10
    // available): the read's time is unknown — "not read yet" beside 10 would be untrue (audit 12-11).
    expect(eq['FBA available']).toBe('AMAZON-EU-FBA pool, FBA stock read time unknown')
    const empty = row('EMPTY', { fbaAvailable: 0, amazonInTransit: 0, markedShipped: 0 })
    expect(calcView(empty, answer([empty]), OPTS).steps.find((s) => s.label === 'FBA available')?.equation).toBe('AMAZON-EU-FBA pool, FBA stock not read yet')
    // A 0 SKU beside SKUs with numbers: the same words as the Status card ("read time unknown"), never "not read yet".
    const other = row('OTHER', { fbaAvailable: 10 })
    expect(calcView(empty, answer([empty, other]), OPTS).steps.find((s) => s.label === 'FBA available')?.equation).toBe('AMAZON-EU-FBA pool, FBA stock read time unknown')
    expect(eq['FBA in transit']).toBe('max(Amazon shipped + receiving 4, marked shipped 6)')
    expect(eq['FBA cover']).toBe('(10 + 6) ÷ 2.0 = 8.0 → 8 days')
    expect(eq['Need']).toBe('max(0, 102 − 10 − 6 − 8)')
    expect(eq['Warehouse free']).toBe('IT-MAIN 500 available − 3 in open drafts − 14 keep-back (1.0 a day × 14 d)')
    expect(eq['Pack · Case + loose']).toBe('4 × 12 + 2 × 6 + 18 loose = 78')
  })

  it('a rule-only step is shown and marked Coming later', () => {
    expect(v.steps.filter((s) => s.later).map((s) => s.label)).toEqual(['Trigger'])
  })

  it('case only vs case + loose: the shared packing; the business\'s setting marked', () => {
    expect(v.sides.map((s) => [s.mode, s.units, s.current])).toEqual([['CASE_ONLY', '60 units', false], ['CASE_AND_LOOSE', '78 units', true]])
    expect(v.sides[0].equation).toBe('4 × 12 + 2 × 6 = 60')
    expect(v.sides[1].after).toBe('FBA cover once all arrives: (10 + 6 + 8 in plans / drafts + 78) ÷ 2.0 = 51 d')
    expect(useLabel(v.sides[0])).toBe('Use Case only · 60')
  })

  it('the side numbers: Amazon says, Ours, From available', () => {
    expect(v).toMatchObject({ amazonSays: '40', ours: '78', fromCode: 'IT-MAIN', fromAvailable: '500', market: 'IT' })
    expect(v.nowLine).toMatch(/In open drafts: 3 units/)
  })

  it('a skipped SKU says why at the pack step and gets no packing, no cover after, no Use', () => {
    const s = row('S', { amazonInTransitStale: true })
    const sv = calcView(s, answer([s]), OPTS)
    expect(sv.skipped).toMatch(/older than 48 h/)
    expect(sv.steps[11].result).toBe('—')
    expect(sv.ours).toBe('—')
    expect(sv.sides).toEqual([])
    expect(useLabel(null)).toBe('Use this')
    expect(useLabel({ mode: 'CASE_AND_LOOSE', title: '', units: '0 units', equation: '', after: '', current: true })).toBe('Save Case + loose for this SKU')
  })

  it('a loose-only business: a Loose only panel, marked; Case only never marked', () => {
    const loose = { ...settings, packMode: 'LOOSE_ONLY' as const }
    const r2 = row('L', { settings: loose })
    const lv = calcView(r2, answer([r2], { settings: loose }), OPTS)
    expect(lv.sides.map((s) => [s.mode, s.current])).toEqual([['CASE_ONLY', false], ['CASE_AND_LOOSE', false], ['LOOSE_ONLY', true]])
    expect(lv.sides[2]).toMatchObject({ title: 'Loose only · FBA settings', units: '78 units', equation: '78 loose = 78' })
  })

  it('step 7 writes the speed with the decimals it has, so the product adds up', () => {
    const odd = row('O', { speed: 31 / 30 })
    const ov = calcView(odd, answer([odd]), OPTS)
    expect(ov.steps[6].equation).toBe('1.0333 × 51 = 52.7 → rounded up')
    expect(ov.steps[6].result).toBe('53')
  })

  it('an unknown SKU says so', () => {
    expect(unknownSku('NOPE')).toBe('No FBA SKU “NOPE” in this read. It may not be sold through FBA, or its SKU changed.')
  })
})

describe('held and keys', () => {
  it('every write is held "Coming later" with its reason', () => {
    for (const reason of Object.values(HELD)) expect(reason).toMatch(/^Coming later: .+\.$/)
    expect(HELD.edit).toMatch(/nothing can be saved/)
  })

  it('the key hints, as the board', () => {
    expect(KEY_HINTS.map((k) => k.keyLabel)).toEqual(['/', 'j', 'k', 'x', 'Enter', 'Esc'])
  })
})

describe('audit 12-11: the Product cell and the calculator title (item 3, 4)', () => {
  it('a row\'s title is the product\'s name (title first, the SKU under it); no name → the SKU', () => {
    const [named, bare] = skuSettingRows(answer([
      row('GALE-JKT-BLK-S', {}, { name: 'GALE Touring Jacket · Black · S' }), row('NO-NAME', {}, { name: null }),
    ]), '')
    expect(named).toMatchObject({ title: 'GALE Touring Jacket · Black · S', sku: 'GALE-JKT-BLK-S' })
    expect(bare).toMatchObject({ title: 'NO-NAME', sku: 'NO-NAME' })
  })

  it('the calculator\'s title names the product (board F04), the words alone before a read', () => {
    const r = row('AIREON-VEST-YEL-L', {}, { name: 'AIREON Hi-Vis Vest · Yellow · L' })
    expect(calcView(r, answer([r]), OPTS).title).toBe('AIREON Hi-Vis Vest · Yellow · L')
    expect(calcTitle('AIREON Hi-Vis Vest · Yellow · L')).toBe('How many to send · AIREON Hi-Vis Vest · Yellow · L')
    expect(calcTitle(null)).toBe('How many to send')
  })
})
