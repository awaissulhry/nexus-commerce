import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import { DEPT_ROWS } from '../../routing/route/fixtures'
import { deptLooksOf } from '../../routing/route/model'
import { costingSettings, type CostingSettings, type RateRow } from './api'
import { deptRatesOf, draftOf, draftProblems, effToday, keeperHeldOf, keeperShown, keeperWrites, leatherPercentsOf, mayChangeRates, percentMore, rateDayOf, rateInUse, RATES_RIGHT, ratesHeldOf, ratesPressOf, settingsInForce, writesOf } from './model'
import { OverheadHint, OverheadLine, RatesWindow, type RatesWindowModel } from './view/RatesWindow'
import { ApiError } from '../../../../../lib/api/errors'
import { overheadRuleInForce, overheadWordsOf, problemKeyOf, refusalOf, type OverheadFacts } from '../now/model'

/**
 * owb-pd5b step 5.4 (S4; design plan § 5zh "The factory's rates") — the rates window: a department's own rate wins over its kind's in the
 * window's preview (the kind's is the fallback), the fields and the switch "One person may keep a cost" only for the person who may
 * change the costing settings, what Save sends (only what changed), the refused fields in words. owb-pd-lm6 (LOOK MATCH, prototype
 * costModal): ONE € field per department that opens with what it counts with today, ONE planned efficiency for the whole factory (put
 * on every department's rate: the server keeps it per rate).
 */

const HERE = dirname(fileURLToPath(import.meta.url))
const looks = deptLooksOf(DEPT_ROWS, 'en')
const words = (locale: (typeof LOCALES)[number]) => CATALOGUE[locale]['products-cost'] ?? {}
const has = (locale: (typeof LOCALES)[number], key: string) => key in words(locale) || (`${key}_one` in words(locale) && `${key}_other` in words(locale))

const rate = (over: Partial<RateRow>): RateRow => ({ id: 'rate', companyId: 'company-1', workCentreKind: 'SEWING', departmentId: null, costPerMinute: '0.55', currency: 'EUR', plannedEfficiencyPct: '80', validFrom: '2026-01-01', status: 'ACTIVE', inForce: true, version: 1, ...over })
const RATES: RateRow[] = [
  rate({ id: 'kind-sewing', workCentreKind: 'SEWING', costPerMinute: '0.55', plannedEfficiencyPct: '80' }),
  rate({ id: 'kind-cutting', workCentreKind: 'CUTTING', costPerMinute: '0.62', plannedEfficiencyPct: '100' }),
  rate({ id: 'dept-stitching', workCentreKind: 'SEWING', departmentId: 'dept-4', costPerMinute: '0.70', plannedEfficiencyPct: '75', version: 3 }),
  rate({ id: 'tenant-cutting', companyId: null, workCentreKind: 'CUTTING', costPerMinute: '0.40' }),
  rate({ id: 'old-pattern', workCentreKind: 'CUTTING', departmentId: 'dept-1', costPerMinute: '9.99', inForce: false }),
]
const SETTINGS: CostingSettings = costingSettings.parse({
  settings: { tenant: { id: 'set-t', companyId: null, overheadPct: '10', version: 2 }, company: { id: 'set-c', companyId: 'company-1', overheadPct: '12.0000', oneKeeperAllowed: false, version: 4 }, inForce: 'set-c' },
})
const rows = deptRatesOf(looks, RATES)
const row = (id: string) => rows.find((entry) => entry.departmentId === id)!

describe('a department\'s own rate wins over its kind\'s', () => {
  it('Stitching has its own rate; Cutting follows its kind (the company\'s, not the tenant-wide one); Molding\'s kind has none here', () => {
    expect(row('dept-4')).toMatchObject({ from: 'DEPARTMENT', own: { id: 'dept-stitching' }, kindRate: { id: 'kind-sewing' } })
    expect(row('dept-2')).toMatchObject({ from: 'KIND', own: null, kindRate: { id: 'kind-cutting' } })
    // An own rate not in force is no rate: Pattern follows its kind.
    expect(row('dept-1')).toMatchObject({ from: 'KIND', own: null })
    expect(row('dept-6').from).toBe('NONE')
  })

  it('the rate a department counts with: its own, else its kind\'s; the efficiency today: one number, or the lowest and the highest', () => {
    expect(rateInUse(row('dept-4'))?.id).toBe('dept-stitching')
    expect(rateInUse(row('dept-2'))?.id).toBe('kind-cutting')
    expect(rateInUse(row('dept-6'))).toBeNull()
    expect(effToday(rows)).toMatchObject({ same: null, low: 75, high: 100 })
    const uniform = deptRatesOf(looks, RATES.map((entry) => ({ ...entry, plannedEfficiencyPct: '80' })))
    expect(effToday(uniform)).toEqual({ same: '80', low: 80, high: 80 })
  })

  it('a closed department has no row', () => {
    const closed = deptLooksOf(DEPT_ROWS.map((entry) => (entry.id === 'dept-8' ? { ...entry, status: 'CLOSED' as const } : entry)), 'en')
    expect(deptRatesOf(closed, RATES).some((entry) => entry.departmentId === 'dept-8')).toBe(false)
  })
})

describe('what Save sends: only what changed', () => {
  const draft = draftOf(SETTINGS, rows)
  it('the window opens with each department\'s cost of one minute today, the efficiency (the departments differ: empty), the overhead and the switch', () => {
    expect(draft.cpm['dept-4']).toBe('0.7')
    expect(draft.cpm['dept-2']).toBe('0.62')
    expect(draft.cpm['dept-6']).toBe('')
    expect(draft).toMatchObject({ eff: '', overhead: '12', oneKeeper: false, reason: '' })
    expect(draftProblems(rows, draft)).toEqual({})
    expect(writesOf(rows, draft, SETTINGS, 'company-1', '2026-11-28')).toEqual([])
    // owr-s4-14c (SP-13; prototype cost.js:110, :133): was "held: nothing changed" (a faded button) — now solid; the press closes with words
    expect(ratesHeldOf({}, [], false)).toBeNull()
    expect(ratesPressOf({}, [])).toEqual({ kind: 'same' })
  })

  it('an own rate is corrected under its version; a department that follows its kind gets its own rate from today', () => {
    const typed = { ...draft, cpm: { ...draft.cpm, 'dept-4': '0.72', 'dept-2': '0,66' } }
    expect(writesOf(rows, typed, SETTINGS, 'company-1', '2026-11-28')).toEqual([
      { kind: 'create', body: { companyId: 'company-1', workCentreKind: 'CUTTING', departmentId: 'dept-2', costPerMinute: '0.66', plannedEfficiencyPct: '100', validFrom: '2026-11-28' } },
      { kind: 'update', rate: row('dept-4').own, body: { costPerMinute: '0.72', plannedEfficiencyPct: '75' } },
    ])
  })

  // FR-13 (fix round 2026-12-21, R4 F5 — money): a fixed clock at 23:30Z is 00:30 in Rome — the new rate starts on the Rome day, never
  // on the UTC day (which is still yesterday then); in summer (UTC+2) 22:30Z is 00:30 Rome too. The door takes its day from rateDayOf.
  it('FR-13: a rate typed at 00:30 Rome (23:30Z) starts on the Rome day, not the UTC day; the door asks rateDayOf, never the UTC day', () => {
    const winter = new Date('2026-12-21T23:30:00.000Z')
    expect(winter.toISOString().slice(0, 10)).toBe('2026-12-21')
    expect(rateDayOf(winter)).toBe('2026-12-22')
    expect(rateDayOf(new Date('2026-07-01T22:30:00.000Z'))).toBe('2026-07-02')
    // Before midnight Rome nothing moves: 22:59Z in winter is 23:59 Rome, the same day.
    expect(rateDayOf(new Date('2026-12-21T22:59:00.000Z'))).toBe('2026-12-21')
    const typed = { ...draft, cpm: { ...draft.cpm, 'dept-2': '0.66' } }
    expect(writesOf(rows, typed, SETTINGS, 'company-1', rateDayOf(winter))).toEqual([
      { kind: 'create', body: { companyId: 'company-1', workCentreKind: 'CUTTING', departmentId: 'dept-2', costPerMinute: '0.66', plannedEfficiencyPct: '100', validFrom: '2026-12-22' } },
    ])
    const door = readFileSync(join(HERE, 'RatesDoor.tsx'), 'utf8')
    expect(door).toContain('const today = rateDayOf()')
    expect(door).not.toContain('toISOString().slice(0, 10)')
  })

  it('ONE efficiency for the whole factory: it goes on the rate of every department that has one (none: no rate made)', () => {
    const writes = writesOf(rows, { ...draft, eff: '85' }, SETTINGS, 'company-1', '2026-11-28')
    expect(writes.length).toBe(rows.filter((entry) => rateInUse(entry)?.costPerMinute).length)
    for (const write of writes) expect(write.kind === 'settings' ? null : write.body.plannedEfficiencyPct).toBe('85')
    expect(writes).toContainEqual({ kind: 'update', rate: row('dept-4').own, body: { costPerMinute: '0.7', plannedEfficiencyPct: '85' } })
    expect(writes.some((write) => write.kind === 'create' && write.body.departmentId === 'dept-6')).toBe(false)
  })

  it('the overhead and the switch: one settings write on the row in force, the switch with its reason', () => {
    const typed = { ...draft, overhead: '15', oneKeeper: true, reason: 'The owner keeps the costs alone' }
    expect(writesOf(rows, typed, SETTINGS, 'company-1', '2026-11-28')).toEqual([{ kind: 'settings', body: { companyId: 'company-1', overheadPct: '15', version: 4, oneKeeperAllowed: true, reason: 'The owner keeps the costs alone' } }])
    expect(writesOf(rows, { ...draft, overhead: '12.0' }, SETTINGS, 'company-1', '2026-11-28')).toEqual([])
  })

  it('refused fields say why (the prototype\'s limits); a press says the first, the button stays solid', () => {
    const typed = { ...draft, cpm: { ...draft.cpm, 'dept-2': '7', 'dept-4': '' }, eff: '10', overhead: '400', oneKeeper: true, reason: '' }
    const problems = draftProblems(rows, typed)
    // owr-s4-6 (C8): no reason here any more — the switch is on Products › Settings › Costing (keeperHeldOf asks the reason there).
    expect(problems).toEqual({
      'cpm.dept-2': { key: 'rates.bad.cpm', params: { max: 5 } },
      // emptied, with a rate: refused (a department with no rate may stay empty)
      'cpm.dept-4': { key: 'rates.bad.cpm', params: { max: 5 } },
      eff: { key: 'rates.bad.eff', params: { min: 20, max: 100 } },
      overhead: { key: 'rates.bad.overhead', params: { max: 300 } },
    })
    // owr-s4-14c (SP-13; prototype cost.js:131 sayBad): was "Save waits on the first" — the button stays solid; the press says the first
    expect(ratesHeldOf(problems, [], false)).toBeNull()
    expect(ratesHeldOf(problems, [], true)).toEqual({ key: 'rates.held.busy' })
    expect(ratesPressOf(problems, [])).toEqual({ kind: 'refused', words: { key: 'rates.bad.cpm', params: { max: 5 } } })
    // the efficiency may stay empty only while the departments differ
    const uniform = deptRatesOf(looks, RATES.map((entry) => ({ ...entry, plannedEfficiencyPct: '80' })))
    expect(draftProblems(uniform, { ...draftOf(SETTINGS, uniform), eff: '' })).toEqual({ eff: { key: 'rates.bad.eff', params: { min: 20, max: 100 } } })
  })

  it('the company\'s switch is read from the company\'s own row only (none: off)', () => {
    expect(settingsInForce(SETTINGS)).toEqual({ row: SETTINGS.settings.company, oneKeeper: false })
    expect(settingsInForce(costingSettings.parse({ settings: { tenant: { id: 'set-t', companyId: null, overheadPct: '10', oneKeeperAllowed: true, version: 2 }, company: null, inForce: 'set-t' } }))).toEqual({ row: expect.objectContaining({ id: 'set-t' }), oneKeeper: false })
  })

  // owb-pd8b (pd3 as landed): the server takes the switch on the company's own row only (400 on the whole factory's).
  const TENANT_IN_FORCE: CostingSettings = costingSettings.parse({
    settings: { tenant: { id: 'set-t', companyId: null, overheadPct: '10', version: 2 }, company: { id: 'set-c', companyId: 'company-1', overheadPct: '0', overheadFromTenant: true, oneKeeperAllowed: false, version: 5 }, inForce: 'set-t' },
  })
  const TENANT_ONLY: CostingSettings = costingSettings.parse({ settings: { tenant: { id: 'set-t', companyId: null, overheadPct: '10', version: 2 }, company: null, inForce: 'set-t' } })
  const keep = { oneKeeper: true, reason: 'The owner keeps the costs alone' }

  it('the switch on a company row that follows the whole factory\'s overhead: its own write, still following (0), under its version', () => {
    expect(writesOf(rows, { ...draftOf(TENANT_IN_FORCE), ...keep }, TENANT_IN_FORCE, 'company-1', '2026-11-28')).toEqual([
      { kind: 'settings', body: { companyId: 'company-1', overheadPct: '0', overheadFromTenant: true, version: 5, oneKeeperAllowed: true, reason: 'The owner keeps the costs alone' } },
    ])
    // The overhead stays on the row in force (the whole factory's); the switch on the company's own.
    expect(writesOf(rows, { ...draftOf(TENANT_IN_FORCE), overhead: '11', ...keep }, TENANT_IN_FORCE, 'company-1', '2026-11-28')).toEqual([
      { kind: 'settings', body: { companyId: null, overheadPct: '11', version: 2 } },
      { kind: 'settings', body: { companyId: 'company-1', overheadPct: '0', overheadFromTenant: true, version: 5, oneKeeperAllowed: true, reason: 'The owner keeps the costs alone' } },
    ])
  })

  it('no company row yet: a new one that follows the whole factory\'s overhead carries the switch; without a company no switch at all', () => {
    expect(writesOf(rows, { ...draftOf(TENANT_ONLY), ...keep }, TENANT_ONLY, 'company-1', '2026-11-28')).toEqual([
      { kind: 'settings', body: { companyId: 'company-1', overheadPct: '0', overheadFromTenant: true, oneKeeperAllowed: true, reason: 'The owner keeps the costs alone' } },
    ])
    expect(keeperShown(null)).toBe(false)
    expect(keeperShown('company-1')).toBe(true)
    expect(writesOf(rows, { ...draftOf(TENANT_ONLY), ...keep }, TENANT_ONLY, null, '2026-11-28')).toEqual([])
  })

  // owr-s4-6 (C8): the switch's door is Products › Settings › Costing; its write is the window's own rule with nothing else typed.
  it('the settings card\'s switch: the same settings write, the overhead untouched; Save waits with why', () => {
    expect(keeperWrites(SETTINGS, 'company-1', true, 'The owner keeps the costs alone')).toEqual([{ kind: 'settings', body: { companyId: 'company-1', overheadPct: '12.0000', version: 4, oneKeeperAllowed: true, reason: 'The owner keeps the costs alone' } }])
    expect(keeperWrites(TENANT_IN_FORCE, 'company-1', true, 'The owner keeps the costs alone')).toEqual([
      { kind: 'settings', body: { companyId: 'company-1', overheadPct: '0', overheadFromTenant: true, version: 5, oneKeeperAllowed: true, reason: 'The owner keeps the costs alone' } },
    ])
    expect(keeperWrites(SETTINGS, 'company-1', false, 'x')).toEqual([])
    expect(keeperWrites(TENANT_ONLY, null, true, 'x')).toEqual([])
    expect(keeperHeldOf(SETTINGS, false, '', false)).toBe('costing.keeper.held.same')
    expect(keeperHeldOf(SETTINGS, true, '  ', false)).toBe('costing.keeper.held.reason')
    expect(keeperHeldOf(SETTINGS, true, 'why', true)).toBe('costing.keeper.held.busy')
    expect(keeperHeldOf(SETTINGS, true, 'why', false)).toBeNull()
  })
})

// owr-s4-6 (C10; prototype cost.js:100, 109): "<leather>, % more than <reference>", read only — worked out exactly from the prices.
describe('the leathers against the main leather', () => {
  it('(price ÷ reference − 1) × 100, whole percent, half away from zero; unknown price → null', () => {
    expect(percentMore('3.00', '2.40')).toBe(25)
    expect(percentMore('2.4', '2.4')).toBe(0)
    expect(percentMore('1.80', '2.40')).toBe(-25)
    expect(percentMore('2.41', '2.40')).toBe(0)
    expect(percentMore('2.412', '2.40')).toBe(1)
    expect(percentMore('0.1', '0.3')).toBe(-67)
    expect(percentMore(null, '2.4')).toBeNull()
    expect(percentMore('2.4', '0')).toBeNull()
    expect(percentMore('abc', '2.4')).toBeNull()
  })
  it('the main leather is the reference (0 %, not listed); without a product no reference and no %', () => {
    const leathers = [
      { id: 'cow', name: 'Cowhide', standardCost: '2.40' },
      { id: 'kan', name: 'Kangaroo', standardCost: '3.60' },
      { id: 'goat', name: 'Goat', standardCost: null },
    ]
    // owr-s4-20b (look round 4 SP-13 a): moved — the reference is the ONE main-material rule's leather (its material and its name), no
    // longer a bare material id (now/route-lines referenceLeatherOf; prototype js/cost.js:98 `ref`, :109)
    expect(leatherPercentsOf(leathers, { itemId: 'cow', name: 'Cowhide' })).toEqual({ reference: 'Cowhide', rows: [{ id: 'kan', name: 'Kangaroo', pct: 50 }, { id: 'goat', name: 'Goat', pct: null }] })
    expect(leatherPercentsOf(leathers, null)).toEqual({ reference: null, rows: leathers.map((leather) => ({ id: leather.id, name: leather.name, pct: null })) })
  })
  it('the window reads them, never a field to type (plan.md § 2); the Cost tab passes the main leather', () => {
    const view = readFileSync(join(HERE, 'view/RatesWindow.tsx'), 'utf8')
    expect(view).toContain("'rates.leatherLess' : 'rates.leatherMore'")
    expect(view).not.toContain('Toggle')
    expect(view).not.toContain('oneKeeper')
    // owr-s4-14c (SP-13): the Cost tab passes the product's main leather. owr-s4-20b (look round 4 SP-13 a): moved — by the ONE main-material
    // rule (the leathers read's `mainMaterial`), no longer "the cost in each leather's `main`, else the record's main line"
    expect(readFileSync(join(HERE, '../page/CostPage.tsx'), 'utf8')).toContain('reference={referenceLeatherOf(leathersView, bomItems ?? [])}')
    expect(readFileSync(join(HERE, 'RatesDoor.tsx'), 'utf8')).toContain("listMaterials(api, { kind: ['LEATHER'], status: 'ACTIVE', limit: 50 })")
  })
})

describe('who changes the rates', () => {
  it('only costing.rates.manage (the person who may change the costing settings today)', () => {
    expect(mayChangeRates((permission) => permission === RATES_RIGHT)).toBe(true)
    expect(mayChangeRates((permission) => permission === 'costing.view')).toBe(false)
  })

  const model = (change: boolean): RatesWindowModel => ({
    state: 'ready',
    problem: null,
    change,
    rows: rows.map((entry) => ({ departmentId: entry.departmentId, dept: entry.dept, cpm: '', saved: rateInUse(entry)?.costPerMinute ?? null })),
    eff: '',
    effToday: effToday(rows),
    products: 12,
    overhead: '12',
    reference: 'Demo cowhide',
    leathers: [{ id: 'kan-1', name: 'Demo kangaroo', pct: 50 }],
    problems: {},
    held: null,
    busy: false,
    saveProblem: null,
    money: (amount) => (amount ? `€${amount}` : '—'),
  })

  // owr-s4-6 (C8): moved from "the act and the switch only with the right" — the window has no switch now.
  it('the WindowShell draws only in a browser: the window is read through its source — the act only with the right, no switch', () => {
    const view = readFileSync(join(HERE, 'view/RatesWindow.tsx'), 'utf8')
    expect(view).toContain("act={model.change && model.state === 'ready' ? { words: t('rates.save')")
    expect(view).not.toContain('fw-ct-rates-keeper')
    // The dialog renders nothing on the server: the rendered window is empty, never a crash.
    expect(render(createElement(RatesWindow, { model: model(false), actions: { onCpm: () => undefined, onEff: () => undefined, onOverhead: () => undefined, onSave: () => undefined, onClose: () => undefined, onRetry: () => undefined } }))).not.toContain('One person may keep a cost')
  })

  it('the settings card opens the same window for the cost grain only; the Cost tab\'s card opens it too; the switch sits on the card (C8)', () => {
    const card = readFileSync(join(HERE, '../../../settings/view/CostingCard.tsx'), 'utf8')
    expect(card).toContain('model.can.costing && model.can.cost ? <RatesDoor companyId={model.companyId} /> : null')
    expect(card).toContain('model.can.ratesManage && keeperShown(model.companyId) ? <KeeperSwitch')
    expect(readFileSync(join(HERE, '../page/CostPage.tsx'), 'utf8')).toContain('<RatesDoor')
    const page = readFileSync(join(HERE, '../../../settings/ProductSettingsPage.tsx'), 'utf8')
    expect(page).toContain("ratesManage: held.has('costing.rates.manage')")
    expect(page).toContain('keeperWrites({ settings: value.settings }, companyId, on, reason)')
    for (const locale of LOCALES) {
      const settings = CATALOGUE[locale]['products-settings'] ?? {}
      for (const key of ['costing.keeper.title', 'costing.keeper.on', 'costing.keeper.off', 'costing.keeper.reason', 'costing.keeper.save', 'costing.keeper.held.same', 'costing.keeper.held.reason', 'costing.keeper.held.busy', 'done.keeperOn', 'done.keeperOff']) expect(settings[key], `${locale} ${key}`).toBeTruthy()
      for (const gone of ['rates.oneKeeper', 'rates.oneKeeperOn', 'rates.oneKeeperOff', 'rates.reason', 'rates.bad.reason']) expect(has(locale, gone), `${locale} ${gone}`).toBe(false)
    }
  })
})

describe('owr-s4-13 — the window\'s note is the design\'s (look S4 K1)', () => {
  it('lib/note, tone info with the info icon, ONE paragraph of the same words (prototype js/cost.js:105) — never the DS Banner', () => {
    const view = readFileSync(join(HERE, 'view/RatesWindow.tsx'), 'utf8')
    expect(view).toContain("import { Note } from '../../../../../../lib/note/Note'")
    // owr-s4-14c (SP-13): the same words, "cost now" and "kept standard cost" in bold (`**…**` drawn by now/view/rich)
    expect(view).toMatch(/<Note tone="info" icon=\{<Info \/>\}>\n\s+\{rich\(model\.products === null \? t\('rates\.movesAll'\) : t\('rates\.movesN', \{ count: model\.products \}\)\)\}\n\s+<\/Note>/)
    expect(view).not.toContain('<Banner tone="info"')
    // the failed read and a refused save stay the DS's danger banners (no note in the design there)
    expect(view.match(/<Banner/g)).toHaveLength(2)
  })
})

describe('words', () => {
  it('every key the rates window names exists in both languages', () => {
    const sources = ['model.ts', 'RatesDoor.tsx', 'view/RatesWindow.tsx'].map((file) => readFileSync(join(HERE, file), 'utf8')).join('\n')
    const keys = [...sources.matchAll(/['"`]((?:rates|common|problem)\.[A-Za-z_.]+[A-Za-z_])['"`]/g)].map((match) => match[1]!)
    expect(keys.length).toBeGreaterThan(30)
    for (const locale of LOCALES) expect([...new Set(keys)].filter((key) => !has(locale, key)), locale).toEqual([])
  })
})

// owr-s4-14c (look round 2 SP-13; prototype js/cost.js:104-110, :131-133, css/v2.css:1240 `.crgrid`, `.crate`)
describe('owr-s4-14c — the rates window as the design', () => {
  const view = () => readFileSync(join(HERE, 'view/RatesWindow.tsx'), 'utf8')
  it('three departments a row (250 px at least each), each the design\'s icon FLAG with no number; "€" before a 76 px field', () => {
    const css = readFileSync(join(HERE, '../now/cost.css'), 'utf8')
    expect(css).toContain('.fw-ct-crgrid {\n  display: grid;\n  grid-template-columns: repeat(auto-fit, minmax(min(250px, 100%), 1fr));')
    expect(css).toContain('.fw-ct-crin .nds-field {\n  width: 76px;')
    expect(view()).toContain('<DeptFlag dept={row.dept} />')
    expect(view()).not.toContain('DeptChip')
    expect(view()).toContain('affix="outside"')
  })
  it('the note\'s "cost now" and "kept standard cost" are bold, in both languages', () => {
    for (const locale of LOCALES) for (const key of ['rates.movesN_one', 'rates.movesN_other', 'rates.movesAll']) expect((words(locale)[key] ?? '').match(/\*\*[^*]+\*\*/g)?.length, `${locale} ${key}`).toBe(2)
    expect(words('en')['rates.movesAll']).toBe('A change moves the **cost now** of every product. A **kept standard cost** stays as it is, until you keep a new one.')
  })
  it('the leathers say "<leather>, % more than <reference>" whenever the reference is known — read only (plan.md § 2)', () => {
    expect(view()).toContain("{model.reference ? t(leather.pct !== null && leather.pct < 0 ? 'rates.leatherLess' : 'rates.leatherMore', { leather: leather.name, reference: model.reference }) : leather.name}")
    // owr-s4-20 (main b52628356f red): `leather\.pct\s*=` also caught the read `leather.pct === null` (owr-s4-15c's "no price" words);
    // read only = no assignment (`=` not followed by `=`), no handler, no field.
    expect(view()).not.toMatch(/onLeather|leather\.pct\s*=(?!=)|<Input[^>]*leather/)
    expect(words('en')['rates.leatherMore']).toBe('{leather}, % more than {reference}')
  })
  it('"Save the rates" is solid with its check: a wrong field says why, nothing changed closes with "No rate changed. The rates stay as they are."', () => {
    expect(view()).toContain("act={model.change && model.state === 'ready' ? { words: t('rates.save'), onAct: actions.onSave, held: model.held ? say(model.held) : null, busy: model.busy, icon: <Check size={14} /> } : null}")
    const door = readFileSync(join(HERE, 'RatesDoor.tsx'), 'utf8')
    expect(door).toContain("if (press.kind === 'refused') return setSaveProblem(press.words)")
    expect(door).toContain("toast(t('rates.noChange'))")
    for (const locale of LOCALES) expect(has(locale, 'rates.noChange'), locale).toBe(true)
    expect(words('en')['rates.noChange']).toBe('No rate changed. The rates stay as they are.')
    for (const locale of LOCALES) expect(has(locale, 'rates.held.same'), `${locale} rates.held.same is gone`).toBe(false)
  })
  it('kept, why: "Overhead, % on the materials and the work" stays — the costing settings\' percent counts on materials AND labour (factory-domain sheet-components)', () => {
    expect(words('en')['rates.overhead']).toBe('Overhead, % on the materials and the work')
  })
})

// owr-s4-15c (look round 3 SP-13; prototype js/cost.js:107-109, css/q-office.css:46 `.qo-cr3 .inp{max-width:140px}`)
describe('owr-s4-15c — the rates window, look round 3', () => {
  const view = () => readFileSync(join(HERE, 'view/RatesWindow.tsx'), 'utf8')
  const door = () => readFileSync(join(HERE, 'RatesDoor.tsx'), 'utf8')

  it('opened from the Cost tab of a product with no main leather: the leathers say so and where to choose it — never "open the rates from its Cost tab"', () => {
    // owr-s4-20b (SP-13 a): moved — the same three words, and none while a product's leathers are not read yet (`fromProduct`)
    expect(view()).toContain("{(model.reference || model.noMainLeather || !model.fromProduct) && <small className=\"fw-ct-hint\">{model.reference ? t('rates.leatherHint') : model.noMainLeather ? t('rates.leatherNoMain') : t('rates.leatherNoReference')}</small>}")
    // the Cost tab says it opens the window from a product; Settings (no product) does not, so its words stay
    expect(readFileSync(join(HERE, '../page/CostPage.tsx'), 'utf8')).toMatch(/<RatesDoor[\s\S]*?\n\s+fromProduct\n[\s\S]*?\/>/)
    expect(readFileSync(join(HERE, '../../../settings/view/CostingCard.tsx'), 'utf8')).not.toContain('fromProduct')
    // only when the reference itself is not known (a main leather past the window's leather list is not "no main leather")
    expect(door()).toContain('noMainLeather: fromProduct && reference === null,')
    // owr-s4-20b (SP-13 a): moved — no default `null` any more: undefined (not read) is not "no main leather"
    // owr-f1-b: moved — the door also takes the product's overhead fact (`overhead`, item 3), still no default `null` for `reference`
    expect(door()).toContain('export function RatesDoor({ companyId, onSaved, reference, fromProduct = false, overhead }: RatesDoorProps)')
    for (const locale of LOCALES) expect(has(locale, 'rates.leatherNoMain'), locale).toBe(true)
    expect(words('en')['rates.leatherNoMain']).toBe('This product has no main leather yet: choose it on its Materials tab, then the % shows here.')
    // the leathers stay read only (plan.md § 2)
    expect(view()).not.toMatch(/onLeather|<Input[^>]*leather/)
  })

  it('the planned efficiency and the overhead fields are 140 px wide (the design), never the column\'s width', () => {
    expect(view().match(/fieldClassName="fw-ct-in140"/g)).toHaveLength(2)
    const css = readFileSync(join(HERE, '../now/cost.css'), 'utf8')
    expect(css).toContain('.fw-ct-in140 {\n  max-width: 140px;\n}')
  })
})

// owr-s4-20b (look round 4 SP-13 a–b; prototype js/cost.js:98 `ref`, :109 "<leather> against <ref>"; the shots `SP-13-429-*`)
describe('owr-s4-20b — the rates window, look round 4', () => {
  const view = () => readFileSync(join(HERE, 'view/RatesWindow.tsx'), 'utf8')
  const door = () => readFileSync(join(HERE, 'RatesDoor.tsx'), 'utf8')
  const leathers = [
    { id: 'lea-100', name: 'Seed cowhide 1.2 mm', standardCost: '4.20' },
    { id: 'lea-110', name: 'Seed kangaroo 1.0 mm', standardCost: '6.30' },
  ]

  it('SP-13 a (bug): the ONE rule\'s leather is the reference — by its material, else by its name; a product that has one never reads "no main leather"', () => {
    // JKT-01 / JKT-02: their leather line SEED-LEA-100 (the rule's step 3) — "<leather>, % more than Seed cowhide 1.2 mm"
    expect(leatherPercentsOf(leathers, { itemId: 'lea-100', name: 'Seed cowhide 1.2 mm' })).toEqual({ reference: 'Seed cowhide 1.2 mm', rows: [{ id: 'lea-110', name: 'Seed kangaroo 1.0 mm', pct: 50 }] })
    // its material not known here (another revision in view): found by its name
    expect(leatherPercentsOf(leathers, { itemId: null, name: 'Seed cowhide 1.2 mm' })).toEqual({ reference: 'Seed cowhide 1.2 mm', rows: [{ id: 'lea-110', name: 'Seed kangaroo 1.0 mm', pct: 50 }] })
    // a main leather past the window's list keeps its name; its % is not known ("No price yet") — never "no main leather yet"
    expect(leatherPercentsOf(leathers, { itemId: 'gone', name: 'Demo goat 1.1 mm' })).toEqual({ reference: 'Demo goat 1.1 mm', rows: leathers.map((leather) => ({ id: leather.id, name: leather.name, pct: null })) })
    // not read yet: no reference, no %
    expect(leatherPercentsOf(leathers, undefined)).toEqual({ reference: null, rows: leathers.map((leather) => ({ id: leather.id, name: leather.name, pct: null })) })
    // "no main leather yet" only when the ONE rule says none (null); while a product's leathers are not read, the hint says nothing
    expect(door()).toContain('noMainLeather: fromProduct && reference === null,\n    fromProduct,')
    expect(door()).toContain('readonly reference?: ReferenceLeather | null')
    expect(door()).toContain("import type { ReferenceLeather } from '../now/route-lines'")
    expect(view()).toContain('readonly fromProduct?: boolean')
    // Settings (no product) keeps its words: it never says `fromProduct`
    expect(readFileSync(join(HERE, '../../../settings/view/CostingCard.tsx'), 'utf8')).toContain('<RatesDoor companyId={model.companyId} />')
  })

  it('SP-13 b: a 429 on open says "Too many requests: wait a moment, then try again." under "The rates could not be read" — never "Something went wrong on the server"', () => {
    const limited = new ApiError('rate_limited', 429, 'rate_limited', 'Too many requests.')
    // the window's read and its save both word the kind through the Cost tab's ONE function (now/model problemKeyOf, refusalOf)
    expect(problemKeyOf(limited)).toBe('problem.rateLimited')
    expect(refusalOf(limited, [])).toEqual({ key: 'problem.rateLimited' })
    expect(door()).toContain("if (!signal.aborted) setLoaded({ status: 'failed', problem: problemKeyOf(error) })")
    expect(door()).toContain('setSaveProblem(refusalOf(error, []))')
    expect(view()).toContain("{t(model.problem ?? 'problem.unavailable')}")
    for (const locale of LOCALES) expect(has(locale, 'problem.rateLimited'), locale).toBe(true)
    expect(words('en')['problem.rateLimited']).toBe('Too many requests: wait a moment, then try again.')
    expect(words('it')['problem.rateLimited']).toBe('Troppe richieste: attendi un momento, poi riprova.')
    expect(words('en')['problem.rateLimited']).not.toBe(words('en')['problem.unavailable'])
  })
})

// owr-s4-21 (look S4 round 5 SP-13, "seen, S4's, tiny"): the € fields' numbers sit at the field's start, as the design's — prototype
// js/cost.js:106 `<span class="muted">€</span><input class="inp num" …>` (base.css:153 `.inp`: no alignment; the design right-aligns `.num`
// only in its tables, v2.css:823 `table.ledger .num`, :888 `table.lt2 .num`, and the sheet's `.cin.num`, v2.css:456 — never the window's
// `.inp`); the shot `SP-13-pc-light-proto.png` shows "0.5" at the left of its field.
describe('owr-s4-21 — the rates window’s € numbers at the field’s start (look round 5 SP-13)', () => {
  const css = () => readFileSync(join(HERE, '../now/cost.css'), 'utf8')
  const view = () => readFileSync(join(HERE, 'view/RatesWindow.tsx'), 'utf8')
  /** The declarations of the FIRST rule whose selector is exactly `selector`. */
  const ruleOf = (text: string, selector: string): string => {
    const at = text.indexOf(`${selector} {`)
    return at < 0 ? '' : text.slice(at, text.indexOf('}', at))
  }

  it('the department € fields: no right alignment any more — the numbers keep their even figures; "€" before a 76 px field as before', () => {
    const input = ruleOf(css(), '.fw-ct-crin input')
    expect(input).toContain('font-variant-numeric: tabular-nums;')
    expect(input).not.toContain('text-align')
    // no other rule aligns a rates field to the end
    expect(css()).not.toMatch(/\.fw-ct-crin[^{]*\{[^}]*text-align/)
    expect(ruleOf(css(), '.fw-ct-in140')).not.toContain('text-align')
    expect(ruleOf(css(), '.fw-ct-crin .nds-field')).toContain('width: 76px;')
    expect(view()).toContain('prefix="€"')
    expect(view()).toContain('affix="outside"')
    expect(view()).toContain('inputMode="decimal"')
  })
})

// owr-f1-b (owr-s4-15c open 2; honest UI): while an overhead RULE is in force on the product, the rates window's "Overhead, %" field says
// so under the design's hint — from the SAME fact as the rates card (now/model overheadOf on the live cost), handed in by the Cost tab.
describe('owr-f1-b — the Overhead field says when an overhead rule is in force', () => {
  const view = () => readFileSync(join(HERE, 'view/RatesWindow.tsx'), 'utf8')
  const door = () => readFileSync(join(HERE, 'RatesDoor.tsx'), 'utf8')
  const money = (amount: string) => `€ ${amount}`
  const RULE: OverheadFacts = { onWork: { low: 25, high: 25 }, onAll: null, fixed: null }
  const SETTINGS_ONLY: OverheadFacts = { onWork: null, onAll: 12, fixed: null }
  const AMOUNT: OverheadFacts = { onWork: null, onAll: null, fixed: '1.50' }

  it('a rule is in force: a percent on the work or an amount; the settings\' percent alone, no line or not read: none', () => {
    expect(overheadRuleInForce(RULE)).toBe(true)
    expect(overheadRuleInForce(AMOUNT)).toBe(true)
    expect(overheadRuleInForce({ onWork: { low: 20, high: 30 }, onAll: null, fixed: '0.40' })).toBe(true)
    expect(overheadRuleInForce(SETTINGS_ONLY)).toBe(false)
    expect(overheadRuleInForce(null)).toBe(false)
    expect(overheadRuleInForce(undefined)).toBe(false)
  })

  it('the hint: the design\'s words, then the rule in the rates card\'s words (en + it); no rule: the design\'s words alone', () => {
    const hint = (facts: OverheadFacts, locale: 'en' | 'it') => textOf(render(createElement(OverheadHint, { rule: overheadWordsOf(facts, 'card', money) }), locale))
    expect(hint(RULE, 'en')).toBe('Rent, power, the office. From 0 to 300. A rule is in force on this product, in place of this percent: overhead 25 % on the work.')
    expect(hint(RULE, 'it')).toBe("Affitto, energia, l'ufficio. Da 0 a 300. Su questo prodotto vale una regola, al posto di questa percentuale: spese generali 25 % sul lavoro.")
    expect(hint(AMOUNT, 'en')).toBe('Rent, power, the office. From 0 to 300. A rule is in force on this product, in place of this percent: overhead € 1.50 for one piece.')
    // the rule's figure is bold, as on the card
    expect(render(createElement(OverheadHint, { rule: overheadWordsOf(RULE, 'card', money) }))).toContain('<b>25 %</b>')
    for (const rule of [null, undefined]) expect(textOf(render(createElement(OverheadHint, { rule })))).toBe('Rent, power, the office. From 0 to 300.')
    for (const locale of LOCALES) expect(has(locale, 'rates.overheadRule'), locale).toBe(true)
  })

  it('the field reads the hint; the door turns the fact into the card\'s words only while a rule is in force; the Cost tab hands in the card\'s own fact', () => {
    expect(view()).toContain("<Field label={t('rates.overhead')} hint={<OverheadHint rule={model.overheadRule} />} error={problem('overhead')}>")
    expect(door()).toContain("overheadRule: overheadRuleInForce(overhead) ? overheadWordsOf(overhead ?? null, 'card', (amount) => money(amount)) : null,")
    const page = readFileSync(join(HERE, '../page/CostPage.tsx'), 'utf8')
    expect(page).toContain('const overheadNow = view && size ? overheadOf(view, size) : undefined')
    expect(page).toContain('rows: deptRatesOf(looks, rateRows), overhead: overheadNow }')
    expect(page).toMatch(/<RatesDoor[\s\S]*?overhead=\{overheadNow\}[\s\S]*?\/>/)
    // Settings (no product, no live cost): nothing is said
    expect(readFileSync(join(HERE, '../../../settings/view/CostingCard.tsx'), 'utf8')).toContain('<RatesDoor companyId={model.companyId} />')
  })

  // owr-s4-29 (F1, named by owr-f1-b): without the costing right the window shows a read-only line, not the field — it says the rule too.
  it('owr-s4-29: the read-only line says the overhead, then the rule in force on a line of its own (en + it); no rule: the overhead alone', () => {
    const line = (overhead: string, facts: OverheadFacts | null, locale: 'en' | 'it' = 'en') =>
      render(createElement(OverheadLine, { overhead, rule: facts && overheadRuleInForce(facts) ? overheadWordsOf(facts, 'card', money) : null }), locale)
    expect(textOf(line('12', RULE))).toBe('Overhead 12 % A rule is in force on this product, in place of this percent: overhead 25 % on the work.')
    expect(line('12', RULE)).toContain('Overhead 12 %<br/>A rule is in force')
    expect(line('12', RULE)).toContain('<b>25 %</b>')
    expect(textOf(line('12', RULE, 'it'))).toBe('Costi generali 12 % Su questo prodotto vale una regola, al posto di questa percentuale: spese generali 25 % sul lavoro.')
    expect(textOf(line('', AMOUNT))).toBe('No overhead yet. A rule is in force on this product, in place of this percent: overhead € 1.50 for one piece.')
    expect(textOf(line('12', SETTINGS_ONLY))).toBe('Overhead 12 %')
    expect(line('12', null)).not.toContain('<br/>')
    expect(textOf(line('', null))).toBe('No overhead yet.')
    expect(view()).toContain('<OverheadLine overhead={model.overhead} rule={model.overheadRule} />')
  })
})
