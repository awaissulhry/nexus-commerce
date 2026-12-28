/**
 * FBA home › SKUs view — the pure part (spec P2 §B3, boards F03FbaSkuSettings, F04FbaCalculator): the address, the reads,
 * the rows (rule, last run, flags, runway), the band strip, the filters, the CSV and the window's numbers.
 */
import { describe, expect, it } from 'vitest'

import { FBA_SEND_DEFAULTS, fbaRuleSettings, fbaSendQty, fbaTargetDays, type FbaSendQtyInput, type FbaSendSettings } from '@nexus/shared/fba-send-qty'

import {
  caseWords, readCaseFacts, countText, decisionWords, filterRows, flagPills, notReadCount, notReadTitle, lastRuns, marketsToRead, parseSkusParams, readHistory, readPending, readRules,
  readRunLines, ruleLine, ruleOf, ruleWords, runwaySpec, skuRows, skusChange, skusCsv, skusPress, skuWindowHref, supplyStoryHref, stripRows, windowRow, windowView,
  type AutoRead, type AutoRule, type FbaSkuAnswer, type FbaSkuRow, type RunLine, type SkuRowView,
} from './skusModel'

const settings: FbaSendSettings = { ...FBA_SEND_DEFAULTS, daysToAmazon: 9, safetyDays: 7, targetCoverDays: 35, packMode: 'CASE_ONLY', rounding: 'UP' }

function row(sku: string, over: Partial<FbaSendQtyInput> = {}, extra: Partial<FbaSkuRow> = {}): FbaSkuRow {
  const input: FbaSendQtyInput = {
    fbaAvailable: 8, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 30, inDrafts: 0, speed: 2.6,
    ownChannelsPerDay: 3.1, fromAvailable: 260, inOpenDraftsFromHere: 48, freeSealed: [{ unitsPerCase: 24, cases: 10 }],
    soldFbaAndFbm: false, settings, ...over,
  }
  const result = fbaSendQty(input)
  return {
    ...result, productId: `p-${sku}`, sku, name: `${sku} name`, amazonSays: { qty: 80, market: 'IT', daysOfSupply: 12, asOf: '2026-12-14T04:00:00Z' },
    sendQty: result.ours?.units ?? null,
    ...({ amazonInTransit: input.amazonInTransit, markedShipped: input.markedShipped, fromAvailable: input.fromAvailable, fromFreeSealed: input.freeSealed, inOpenDraftsFromHere: input.inOpenDraftsFromHere, ownChannelsPerDay: input.ownChannelsPerDay } as object),
    ...extra,
  } as FbaSkuRow
}

const answer = (rows: FbaSkuRow[]): FbaSkuAnswer => ({
  from: { id: 'w1', code: 'IT-MAIN' }, market: 'IT', pool: { locationId: 'l1', code: 'OV2-FBA-IT', markets: ['IT'] },
  settings, settingsSource: 'BUSINESS', speedWindowDays: 30, generatedAt: '2026-12-14T09:00:00Z', truncated: false, rows,
})

const rule = (id: string, over: Partial<AutoRule> = {}): AutoRule => ({
  id, name: id, level: 'PROPOSE', scope: 'BUSINESS', market: 'IT', brands: [], productIds: [], overrides: {}, maxUnitsPerSku: null,
  createdAt: '2026-11-01T00:00:00Z', lastRunId: null, ...over,
})
const line = (productId: string, ruleId: string, runDay: string, over: Partial<RunLine> = {}): RunLine => ({
  id: `${ruleId}-${productId}-${runDay}`, productId, runId: `run-${ruleId}-${runDay}`, ruleId, runDay, band: 'CRITICAL', cover: 3, need: 95, ours: 96,
  decision: 'PROPOSE', reason: 'band CRITICAL', ...over,
})

describe('the address', () => {
  it('reads q, band, market, srule, decision and sku; the old ?calc= opens the window too', () => {
    expect(parseSkusParams('')).toEqual({ q: '', band: null, supply: null, market: null, rule: null, decision: null, sku: null, unread: null, tab: null })
    expect(parseSkusParams('view=skus&q=%20vest%20&band=Low&market=de&srule=r1&decision=proposed&sku=A-1'))
      .toEqual({ q: 'vest', band: 'low', supply: 'LOW', market: 'DE', rule: 'r1', decision: 'proposed', sku: 'A-1', unread: null, tab: null })
    // v3: the Supply filter; the old band filter (Proposals' strip) is read as the same level.
    expect(parseSkusParams('supply=over').supply).toBe('OVER')
    expect(parseSkusParams('supply=OUT&band=ok').supply).toBe('OUT')
    expect(parseSkusParams('supply=nope').supply).toBeNull()
    // An address saved before the one ladder: High and Reorder open Low.
    expect(parseSkusParams('band=High').band).toBe('low')
    expect(parseSkusParams('band=reorder').band).toBe('low')
    expect(parseSkusParams('calc=GALE-JKT-BLK-M&band=nope&market=Germany').sku).toBe('GALE-JKT-BLK-M')
    expect(parseSkusParams('band=nope&decision=maybe')).toMatchObject({ band: null, decision: null })
  })

  it('a change becomes address keys; opening or closing the window drops calc', () => {
    expect(skusChange({ band: 'critical' })).toEqual({ band: 'critical' })
    expect(skusChange({ supply: 'CRITICAL' })).toEqual({ supply: 'critical', band: null })
    expect(skusChange({ supply: null })).toEqual({ supply: null, band: null })
    expect(skusChange({ rule: 'r1', decision: null })).toEqual({ srule: 'r1', decision: null })
    expect(skusChange({ sku: 'A-1' })).toEqual({ sku: 'A-1', calc: null, tab: null })
    expect(skusChange({ sku: null, q: '  ' })).toEqual({ sku: null, calc: null, tab: null, q: null })
  })

  it('FW-14: the window’s Supply story tab is `&tab=supply`, only with a window open; ▲ / ▼ pass it on, Close drops it', () => {
    expect(parseSkusParams('sku=A-1&tab=supply').tab).toBe('supply')
    expect(parseSkusParams('sku=A-1&tab=SUPPLY').tab).toBe('supply')
    expect(parseSkusParams('sku=A-1&tab=overview').tab).toBeNull()
    // v3 (F40): Forecast, Case pack and Runs are tabs too.
    expect(['forecast', 'case', 'runs', 'nope'].map((t) => parseSkusParams(`sku=A-1&tab=${t}`).tab)).toEqual(['forecast', 'case', 'runs', null])
    // The plan window's own tab (`?plan=…&tab=skus`) is not the SKU window's.
    expect(parseSkusParams('plan=p1&tab=supply').tab).toBeNull()
    expect(skusChange({ tab: 'supply' })).toEqual({ tab: 'supply' })
    expect(skusChange({ sku: 'B-2', tab: 'supply' })).toEqual({ sku: 'B-2', tab: 'supply', calc: null })
    expect(skusChange({ sku: null })).toEqual({ sku: null, calc: null, tab: null })
    expect(supplyStoryHref('GALE-JKT-BLK-M', 'it')).toBe('/fulfillment/outbound/fba?view=skus&sku=GALE-JKT-BLK-M&market=IT&tab=supply')
  })

  it('the window of a SKU is an address of the FBA home', () => {
    expect(skuWindowHref('A B/1')).toBe('/fulfillment/outbound/fba?view=skus&sku=A%20B%2F1')
    expect(skuWindowHref('A-1', 'de')).toBe('/fulfillment/outbound/fba?view=skus&sku=A-1&market=DE')
  })
})

describe('the reads', () => {
  it('rules, run lines, history (newest first) and the open proposals; anything else is no answer', () => {
    const rules = readRules(200, { rules: [{ id: 'r1', name: 'GALE', level: 'PROPOSE', scope: 'BRAND', market: 'DE', brands: ['GALE'], productIds: [], overrides: { targetCoverDays: 60 }, maxUnitsPerSku: 240, createdAt: 'x', lastRun: { id: 'run1' } }, { nope: 1 }] })
    expect(rules).toEqual([expect.objectContaining({ id: 'r1', scope: 'BRAND', brands: ['GALE'], maxUnitsPerSku: 240, lastRunId: 'run1', overrides: { targetCoverDays: 60 } })])
    expect(readRules(403, null)).toBeNull()
    expect(readRules(200, { rules: 'x' })).toBeNull()

    const lines = readRunLines(200, { run: { id: 'run1', ruleId: 'r1', runDay: '2026-12-13' }, skus: [{ id: 's1', productId: 'p1', band: 'HIGH', cover: 5, need: 92, ours: 96, decision: 'PROPOSE', reason: null }, { id: 's2' }] })
    expect(lines).toEqual([{ id: 's1', productId: 'p1', runId: 'run1', ruleId: 'r1', runDay: '2026-12-13', band: 'HIGH', cover: 5, need: 92, ours: 96, decision: 'PROPOSE', reason: null }])
    expect(readRunLines(500, {})).toEqual([])

    const hist = readHistory(200, { history: [{ id: 'a', productId: 'p1', runId: 'x', ruleId: 'r1', runDay: '2026-12-11', band: 'WEIRD', decision: 'OK' }, { id: 'b', productId: 'p1', runId: 'y', ruleId: 'r1', runDay: '2026-12-13', decision: 'SKIP' }] })
    expect(hist?.map((h) => h.id)).toEqual(['b', 'a'])
    expect(hist?.[1].band).toBeNull()
    expect(readHistory(404, null)).toBeNull()
    // The server names the product once, at the top, not on each line (rules.service skuHistory): the lines still count.
    const top = readHistory(200, { productId: 'p9', days: 60, history: [{ id: 'c', runId: 'z', ruleId: 'r1', runDay: '2026-12-13', decision: 'OBSERVE', ours: 12 }] })
    expect(top).toEqual([expect.objectContaining({ id: 'c', productId: 'p9', decision: 'OBSERVE', ours: 12 })])
    expect(lastRuns(top!, [])).toHaveLength(1)

    const pending = readPending(200, { proposals: [{ id: 'pr1', runId: 'y', lines: [{ productId: 'p1' }, { productId: 'p2', skipped: true }] }] })
    expect(pending).toEqual([{ id: 'pr1', runId: 'y', productIds: ['p1'] }])
  })
})

describe('the rule of a SKU', () => {
  const business = rule('all-it', { createdAt: '2026-11-01' })
  const brand = rule('gale-it', { scope: 'BRAND', brands: ['GALE'], createdAt: '2026-11-02' })
  const sku = rule('vest', { scope: 'SKU', productIds: ['p-V'], createdAt: '2026-11-03' })
  const de = rule('all-de', { market: 'DE' })

  it('a SKU rule naming it wins; else the rule of its newest line in this market; else the market’s every-brand rule', () => {
    expect(ruleOf('p-V', 'IT', [business, brand, sku], [line('p-V', 'gale-it', '2026-12-13')])?.id).toBe('vest')
    expect(ruleOf('p-G', 'IT', [business, brand, de], [line('p-G', 'all-de', '2026-12-14'), line('p-G', 'gale-it', '2026-12-13'), line('p-G', 'all-it', '2026-12-10')])?.id).toBe('gale-it')
    expect(ruleOf('p-X', 'IT', [business, brand], [])?.id).toBe('all-it')
    expect(ruleOf('p-X', 'FR', [business, brand], [])).toBeNull()
  })

  it('words: the rule’s own name (as Rules and Proposals say it); the line merges the rule over the settings, level Off / Watch / Propose', () => {
    expect(ruleWords({ ...sku, name: 'AIREON vest L → Amazon IT' })).toBe('AIREON vest L → Amazon IT')
    expect(ruleLine({ ...business, maxUnitsPerSku: 240 }, settings)).toBe('Case only, round up · target 51 d (default) · max 240 a SKU · level Propose')
    expect(ruleLine({ ...sku, level: 'OBSERVE', overrides: { targetCoverDays: 60, packMode: 'CASE_AND_LOOSE', rounding: 'NEAREST' } }, settings))
      .toBe('Case + loose, round to nearest · target 76 d (this rule) · no max a SKU · level Watch')
  })
})

describe('decisions in words', () => {
  it('the grid’s pill and the window’s longer words', () => {
    const l = line('p', 'r', '2026-12-14')
    expect(decisionWords(l)).toEqual({ key: 'proposed', text: 'Proposed 96', tone: 'info' })
    expect(decisionWords(l, { long: true, pending: true }).text).toBe('Proposed 96 · pending')
    expect(decisionWords({ ...l, decision: 'OBSERVE', ours: 22 }).text).toBe('Watched 22')
    expect(decisionWords({ ...l, decision: 'IN_DRAFT' }, { inDrafts: 24 }).text).toBe('In a draft (24)')
    expect(decisionWords({ ...l, decision: 'SKIP', reason: 'Rule off' }, { long: true }).text).toBe('Skipped: Rule off')
    expect(decisionWords({ ...l, decision: 'OK', reason: 'cover 30 d above 16 d' }).text).toBe('OK · not due')
    expect(decisionWords({ ...l, decision: 'OK', band: null, cover: null }).text).toBe('OK · no sales')
    expect(decisionWords({ ...l, decision: 'BELOW_MIN' }).key).toBe('too-small')
  })
})

describe('the rows', () => {
  const critical = row('GALE-JKT-BLK-M')
  const ok = row('AIREON-VEST-YEL-M', { fbaAvailable: 200, inOpenPlans: 0 })
  const stale = row('XAVIA-GLV-BLK-S', { amazonInTransitStale: true })
  const noSales = row('MOSS-KEY-BLK', { speed: 0, fbaAvailable: 3 }, { amazonSays: null })
  const capped = row('AIREON-VEST-YEL-L', { fromAvailable: 70, inOpenDraftsFromHere: 2, ownChannelsPerDay: 1, freeSealed: [{ unitsPerCase: 24, cases: 3 }], fbaAvailable: 30, inOpenPlans: 0 })
  const a = answer([ok, critical, stale, noSales, capped])
  const auto: AutoRead = {
    rules: [rule('all-it', { lastRunId: 'run1' })],
    lines: [line('p-GALE-JKT-BLK-M', 'all-it', '2026-12-14'), line('p-AIREON-VEST-YEL-M', 'all-it', '2026-12-14', { decision: 'OK', reason: 'cover 76 d' })],
  }
  const rows = skuRows(a, auto)
  const by = (sku: string) => rows.find((r) => r.sku === sku)!

  it('every cell from the read: band, cover, need, Ours and its pack, Amazon says (advice), rule, last run', () => {
    expect(by('GALE-JKT-BLK-M')).toMatchObject({
      market: 'IT', bandText: 'Critical', bandTone: 'danger', cover: '3 d', need: '95', ours: '96', pack: '4 × 24', amazonSays: '80',
      ruleText: 'all-it', decisionText: 'Proposed 96', decisionKey: 'proposed', inRun: true,
    })
    expect(by('AIREON-VEST-YEL-M')).toMatchObject({ bandText: 'OK', bandTone: 'success', ours: '—', decisionText: 'OK · not due' })
    expect(by('MOSS-KEY-BLK')).toMatchObject({ bandText: 'No band', cover: '—', amazonSays: 'no advice', runway: null, decisionKey: 'none', decisionText: 'No run yet' })
  })

  it('a skipped SKU: no need, no Ours, no runway; its pill has the stored words', () => {
    expect(by('XAVIA-GLV-BLK-S')).toMatchObject({ need: '—', ours: '—', pack: '', runway: null })
    expect(by('XAVIA-GLV-BLK-S').flags).toEqual([expect.objectContaining({ label: 'Inbound old', words: expect.stringContaining('older than 48 h') })])
    expect(by('MOSS-KEY-BLK').flags[0]).toMatchObject({ label: 'No Amazon sales', words: 'No Amazon sales in the speed window: no cover and no need' })
  })

  it('a SKU whose Amazon number was not read: its pill says why, also under a rule\'s own days; `unread` shows it with or without a rule', () => {
    const two = row('XAVIA-HLM-WHT-S', { amazonNotRead: 'TWO_SKUS' })
    const pill = expect.objectContaining({ key: 'AMAZON_NOT_READ', label: 'Not read · 2 seller SKUs', words: 'Amazon number not read: two seller SKUs' })
    const own = skuRows(answer([critical, two]), { rules: [rule('own', { overrides: { targetCoverDays: 60 } })], lines: [] })
    expect(own.find((r) => r.sku === two.sku)).toMatchObject({ need: '—', ours: '—', flags: [pill] })
    const loose = skuRows(answer([critical, two]), { rules: [], lines: [] })
    const none = { q: '', supply: null, rule: null, decision: null }
    expect(filterRows(loose, none, true)).toHaveLength(0)
    expect(filterRows(loose, { ...none, unread: '1' }, true).map((r) => r.sku)).toEqual([two.sku])
    expect(parseSkusParams('unread=1').unread).toBe('1')
    expect([notReadCount(1), notReadCount(6)]).toEqual(['1 row · one a market', '6 rows · one a market'])
    expect([notReadTitle(1), notReadTitle(9)]).toEqual(['The Amazon number of 1 SKU could not be used', 'The Amazon number of 9 SKUs could not be used'])
  })

  it('a capped SKU: "Capped · n free", and its runway sends the need with the cap at Ours', () => {
    const c = by('AIREON-VEST-YEL-L')
    expect(capped.limitedBy).toBe('WAREHOUSE')
    expect(c.flags[0].label).toBe(`Capped · ${capped.warehouseFree} free`)
    expect(c.runway?.send?.units).toBe(capped.need)
    expect(c.runway?.cap).toEqual({ units: capped.ours!.units, reason: 'IT-MAIN free stock' })
    expect(flagPills(capped, 'IT-MAIN')[0].words).toContain('IT-MAIN free stock')
  })

  it('sorted by rule, then band (worst first); unruled rows last', () => {
    expect(rows.map((r) => r.sku)).toEqual(['GALE-JKT-BLK-M', 'XAVIA-GLV-BLK-S', 'AIREON-VEST-YEL-L', 'AIREON-VEST-YEL-M', 'MOSS-KEY-BLK'])
  })

  it('without the rules read: rule and last run say "—"', () => {
    expect(skuRows(a, null)[0]).toMatchObject({ ruleText: '—', decisionText: '—' })
  })

  it('"Send 36 units" for the rows shown: the units of the SKUs that need some, one market a send', () => {
    const at = (sku: string, over: Partial<SkuRowView> = {}): SkuRowView => ({ ...by('GALE-JKT-BLK-M'), sku, productId: sku, market: 'IT', sendNow: 0, inDrafts: 0, ...over })
    const four = [at('M', { sendNow: 4 }), at('L', { sendNow: 25 }), at('XL', { sendNow: 3 }), at('XXL', { sendNow: 4 }), at('S')]
    const draft = (units: number, over = {}) => ({ status: 'DRAFT', market: 'IT', from: 'IT-MAIN', units, ...over })
    expect(skusPress(four, 'IT-MAIN', [])).toEqual({ label: 'Send 36 units', shown: 36, market: 'IT', productIds: ['M', 'L', 'XL', 'XXL'], held: null })
    // Another market's draft, another warehouse's draft and a send that is no draft change nothing.
    expect(skusPress(four, 'IT-MAIN', [draft(9, { market: 'DE' }), draft(9, { from: 'IT-2' }), draft(9, { status: 'READY_TO_SHIP' })])?.label).toBe('Send 36 units')
    expect(skusPress(four, 'IT-MAIN', [draft(11)])).toMatchObject({ label: 'Continue · 47 units', shown: 47 })
    expect(skusPress([at('L', { inDrafts: 25 })], 'IT-MAIN', [draft(36)])).toMatchObject({ label: 'Continue · 36 units', productIds: ['L'] })
    expect(skusPress([at('S')], 'IT-MAIN', [draft(36)])).toBeNull()
    expect(skusPress([...four, at('M', { market: 'DE', sendNow: 4 })], 'IT-MAIN', [])).toMatchObject({ label: 'Send to Amazon', held: 'Pick one market first: one send goes to one market.' })
  })

  it('filters: search, supply level, rule (or none), decision; v3 lists the SKUs in a rule', () => {
    expect(filterRows(rows, { q: 'gale', supply: null, rule: null, decision: null }).map((r) => r.sku)).toEqual(['GALE-JKT-BLK-M'])
    expect(filterRows(rows, { q: '', supply: 'CRITICAL', rule: null, decision: null }).map((r) => r.sku)).toEqual(['GALE-JKT-BLK-M', 'XAVIA-GLV-BLK-S'])
    expect(filterRows(rows, { q: '', supply: null, rule: 'all-it', decision: 'proposed' }).map((r) => r.sku)).toEqual(['GALE-JKT-BLK-M'])
    const none = skuRows(a, { rules: [], lines: [] })
    expect(filterRows(none, { q: '', supply: null, rule: 'none', decision: null })).toHaveLength(5)
    expect(filterRows(none, { q: '', supply: null, rule: null, decision: null }, true)).toHaveLength(0)
    expect(filterRows(none, { q: '', supply: null, rule: null, decision: null }, false)).toHaveLength(5)
  })

  it('the strip counts the SKUs in a rule that runs; the count says "in a rule"', () => {
    // An Off rule's SKUs are listed, never counted (the run's bands count the same set).
    const off = skuRows(a, { rules: [rule('all-it', { level: 'OFF' })], lines: [] })
    expect(stripRows(off)).toHaveLength(0)
    expect(stripRows(rows)).toHaveLength(5)
    expect(rows.map((r) => r.supplyLevel)).toEqual(['CRITICAL', 'CRITICAL', 'LOW', 'OK', null])
    expect(countText(42)).toBe('42 SKUs in a rule')
    expect(countText(1, false)).toBe('1 FBA SKU · live numbers')
  })

  it('v3 cells: send line, case pack, min – max, Amazon advice, last night', () => {
    const g = by('GALE-JKT-BLK-M')
    expect(g.sendLine).toMatchObject({ atAmazon: 38, send: 96, target: 133, lead: 'need 95 →', bold: '96', tail: null })
    expect(g.casePack).toEqual({ kind: 'units', units: 24, text: '24' })
    expect(g.minMax).toBe('—')
    expect(g.advice).toMatchObject({ kind: 'meter', ours: 96, amazon: 80, oursText: '96', amazonText: '80' })
    expect([g.lastNightText, g.lastNightTone]).toEqual(['Proposed 96', 'info'])
    expect(by('MOSS-KEY-BLK').advice).toEqual({ kind: 'none', text: 'no advice (IT)' })
    expect(by('AIREON-VEST-YEL-M').lastNightText).toBe('OK · not due')
    const limited = skuRows(a, { ...auto, unitLimits: { min: 12, max: 120 } })
    expect(limited.find((r) => r.sku === 'GALE-JKT-BLK-M')!.minMax).toBe('12 – 120')
  })

  it('the CSV: a head, one line per row, numbers bare, a formula defused', () => {
    const csv = skusCsv([{ ...by('GALE-JKT-BLK-M'), name: '=cmd' }]).split('\n')
    expect(csv[0]).toBe('SKU,Name,Market,Supply,Cover,Need,Ours,Pack,Case pack,Min – max,Amazon says,Rule,Last night,Flag')
    expect(csv[1]).toBe('GALE-JKT-BLK-M,\'=cmd,IT,Critical,3,95,96,4 × 24,24,—,80,all-it,Proposed 96,')
  })
})

describe('the runway', () => {
  it('on hand = FBA available + in transit; plans and drafts land with the send on day L; target L + SD + C; host bands', () => {
    const r = runwaySpec(row('A'), settings, 'IT-MAIN')!
    expect(r).toMatchObject({ speed: 2.6, onHand: 8, inbound: [{ day: 9, units: 30 }], send: { units: 96, arriveDay: 9 }, cap: null, targetDays: 51 })
    expect(r.bands.map((b) => [b.label, b.until, b.tone])).toEqual([['Critical', 5, 'bad'], ['Low', 16, 'warn'], ['OK', 100000, 'good']])
    expect(runwaySpec(row('B', { speed: 0 }), settings, 'IT-MAIN')).toBeNull()
  })
})

describe('the SKU window', () => {
  const r = row('GALE-JKT-BLK-M')
  const auto: AutoRead = { rules: [rule('all-it', { maxUnitsPerSku: 240 })], lines: [] }
  const v = windowView(r, answer([r]), auto, 'UTC')

  it('the header: title · SKU, the market, From, rule and its level', () => {
    expect(v.title).toBe('GALE-JKT-BLK-M name · GALE-JKT-BLK-M')
    expect(v.subtitle).toBe('Amazon IT · from IT-MAIN · rule all-it · Propose')
    expect(v.casePack.productHref).toContain('p-GALE-JKT-BLK-M')
  })

  it('the waterfall adds up: speed × days − at Amazon − on the way − in plans = need → packed = Ours', () => {
    expect(v.whyTitle).toBe('Why 96 units · forecast send line')
    expect(v.waterfall!.map((s) => [s.label, s.amount])).toEqual([
      ['Speed 2.6 a day × 51 d', 133], ['− At Amazon now', -8], ['− On the way to Amazon', 0], ['− In open plans and drafts', -30],
      ['= Need', 95], ['Packed 4 × 24, round up', 1], ['= Ours · 4 × 24', 96],
    ])
  })

  it('the numbers, the stored steps, Amazon says vs ours, the rule', () => {
    expect(v.facts.map((f) => f.label)).toEqual(['Speed', 'At Amazon', 'On the way', 'In open plans and drafts', 'IT-MAIN free', 'Amazon says'])
    expect(v.facts[4].value).toMatch(/^\d+ = 260 − 48 in drafts − \d+ kept back \(3\.1 a day × 14 d\)$/)
    expect(v.maths).toEqual(r.steps)
    expect(v.supplyLanes).toEqual({ own: 'Own · IT-MAIN', fba: 'Amazon · IT' })
    expect(v.versus).toEqual({ ours: 96, amazon: 80, words: 'Ours 96 · Amazon says 80' })
    expect(v.rule).toEqual({ id: 'all-it', heading: 'This SKU’s rule · all-it', line: 'Case only, round up · target 51 d (default) · max 240 a SKU · level Propose' })
  })

  it('no rule, no sales: it says so instead of drawing', () => {
    const n = windowView(row('X', { speed: 0 }), answer([]), { rules: [], lines: [] }, 'UTC')
    expect(n.rule).toBeNull()
    expect(n.noRule).toBe('No rule covers this SKU in IT: the daily run does not look at it.')
    expect([n.runway, n.waterfall]).toEqual([null, null])
  })

  it('last runs: newest ten, stored numbers, a pending proposal says so', () => {
    const hist = [line('p', 'r', '2026-12-14', { runId: 'run14' }), line('p', 'r', '2026-12-11', { decision: 'SKIP', reason: 'enough at Amazon', band: 'HIGH', cover: 7, need: 64, ours: 72 })]
    const out = lastRuns(hist, [{ id: 'pr', runId: 'run14', productIds: ['p'] }])
    expect(out.map((o) => [o.run, o.band, o.cover, o.need, o.ours, o.decision])).toEqual([
      ['14 Dec', 'CRITICAL', '3 d', '95', '96', 'Proposed 96 · pending'],
      ['11 Dec', 'HIGH', '7 d', '64', '72', 'Skipped: enough at Amazon'],
    ])
    expect(lastRuns(Array.from({ length: 14 }, (_, i) => line('p', 'r', `2026-12-${String(i + 1).padStart(2, '0')}`)), [])).toHaveLength(10)
  })
})

describe('the SKU window works with the numbers of the rule it names (one source of the target days)', () => {
  // The seed's AIREON vest: a SKU rule with its own target cover (70 d) over the business's 35 d.
  const vest = row('AIREON-VEST-YEL-L', { speed: 3.9, fbaAvailable: 120, inOpenPlans: 0, inOpenDraftsFromHere: 0, freeSealed: [{ unitsPerCase: 12, cases: 20 }] })
  const own = rule('vest', { name: 'AIREON vest L → Amazon IT', scope: 'SKU', productIds: [vest.productId], level: 'OBSERVE', overrides: { targetCoverDays: 70, packMode: 'CASE_ONLY', rounding: 'NEAREST' } })
  const auto: AutoRead = { rules: [own], lines: [] }
  const v = windowView(vest, answer([vest]), auto, 'UTC')
  const ruled = fbaRuleSettings(settings, own.overrides)

  it('the waterfall, the runway target and the rule line all say the rule’s target days', () => {
    expect(fbaTargetDays(ruled)).toBe(86)
    expect(v.rule?.line).toContain('target 86 d (this rule)')
    expect(v.rule?.line).toContain('level Watch')
    expect(v.waterfall?.[0].label).toBe('Speed 3.9 a day × 86 d')
    expect(v.runway?.targetDays).toBe(86)
  })

  it('need and Ours are the run’s calculator with the rule’s settings, not the business’s', () => {
    const expected = fbaSendQty({
      fbaAvailable: 120, amazonInTransit: 0, amazonInTransitStale: false, markedShipped: 0, inOpenPlans: 0, inDrafts: 0, speed: 3.9,
      ownChannelsPerDay: 3.1, fromAvailable: 260, inOpenDraftsFromHere: 0, freeSealed: [{ unitsPerCase: 12, cases: 20 }], soldFbaAndFbm: false, settings: ruled,
    })
    expect(expected.need).not.toBe(vest.need)
    expect(v.waterfall?.find((s) => s.id === 'need')?.amount).toBe(expected.need)
    expect(v.versus.ours).toBe(expected.ours?.units ?? null)
    const gridRow = skuRows(answer([vest]), auto)[0]
    expect([gridRow.need, gridRow.ruleNumbers, gridRow.ruleText]).toEqual([expected.need.toLocaleString('en-GB'), true, 'AIREON vest L → Amazon IT'])
  })
})

describe('every market a rule names', () => {
  it('reads the asked market; else each rule market (A–Z); else the server default', () => {
    expect(marketsToRead('DE', [{ market: 'IT' }])).toEqual(['DE'])
    expect(marketsToRead(null, [{ market: 'IT' }, { market: 'DE' }, { market: 'it' }])).toEqual(['DE', 'IT'])
    expect(marketsToRead(null, null)).toEqual([null])
  })

  it('the window opens a SKU read in another market: the asked market, else the one whose rule runs', () => {
    const it = answer([row('GALE-JKT-BLK-L')])
    const de = { ...answer([row('GALE-JKT-BLK-L')]), market: 'DE' }
    const auto: AutoRead = { rules: [rule('it', { level: 'OFF' }), rule('de', { market: 'DE' })], lines: [] }
    const rows = skuRows([it, de], auto)
    expect(rows.map((r) => r.id)).toEqual(['DE:p-GALE-JKT-BLK-L', 'IT:p-GALE-JKT-BLK-L'])
    expect(windowRow('GALE-JKT-BLK-L', [it, de], rows, null)?.answer.market).toBe('DE')
    expect(windowRow('GALE-JKT-BLK-L', [it, de], rows, 'IT')?.answer.market).toBe('IT')
    expect(windowRow('NOPE', [it, de], rows, null)).toBeNull()
  })
})

describe('the case of a SKU (its own read)', () => {
  const words = (template: unknown) => caseWords({ data: readCaseFacts(200, { casePacks: [{ template }] }), error: null })
  it('size and weight as saved; what is missing is named', () => {
    expect(words({ lengthCm: 40, widthCm: 30, heightCm: 25, weightKg: 12, weightVerifiedAt: '2026-12-01T00:00:00Z' })).toBe('40 × 30 × 25 cm · 12 kg, weighed')
    expect(words({ lengthCm: 40, widthCm: null, heightCm: 25, weightKg: null, weightVerifiedAt: null })).toBe('no size saved · no weight saved')
    expect(words(null)).toBe('No case saved on the product')
    expect(caseWords({ data: null, error: null })).toBe('Reading…')
    expect(caseWords({ data: null, error: 'x' })).toBe('Could not be read')
    expect(() => readCaseFacts(500, null)).toThrow()
  })
})
