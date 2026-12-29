import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GATE_ITEMS, GATE_STATES } from '@nexus/factory-domain/product/release/gate'
import { ApiError } from '../../../../lib/api/errors'
import type { DesignScreen } from '../../../../lib/design/design-screen'
import { LOCALES } from '../../../../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { demoBom, demoRouting, demoStyle, REV, STYLE_ID } from '../demo/fixtures'
import { STYLE_TABS, tabsFor } from '../model'
import {
  effectsOf,
  findingWords,
  fixHref,
  itemViews,
  meterTone,
  OWN_FINDING_CODES,
  pctText,
  pickOf,
  onlyEmpty,
  releaseAnywayOf,
  releaseGateHeld,
  samePick,
  scopeChoices,
  sortChecks,
  stopWarnings,
  scopeSay,
  scopeToSend,
  togglePick,
  WHOLE,
  writeFault,
  type ReleaseState,
} from '../release/model'
import { changeLines, costLines, costState, defaultPair, mayWiden, moneyOf, pairHeld, pairIn, releasedText, versionsCan } from './model'
import { demoCompare, demoGate, designScreen as versionsScreen, emptyGate, RELEASED_PART, STYLE_ORDERS, STYLE_REQUESTS, VERSIONS } from './fixtures'
// owr-s4-14b item 14: What changed (the product history), the short day, the revision rows by name.
import { historyDetail, historyIcon, historyRowsOf, historyWhat, historyWhen, historyWho, peopleOf, shortDay, shownRows, type ProductHistoryView } from './history-model'
import { revisionLinesOfStyle } from './model'
import { HistorySection } from './view/HistorySection'
import { sums } from '../../../../lib/testing/sums'

const CW = { BLK: '0190f0e2-7777-7000-8000-000000000011', ANT: '0190f0e2-7777-7000-8000-000000000012', RED: '0190f0e2-7777-7000-8000-000000000013' }
const ready = (over: Partial<ReleaseState> = {}, gate = demoGate()): ReleaseState => ({ mode: 'release', gate: { status: 'ready', value: gate }, pick: WHOLE, none: { colourways: false, sizes: false }, partial: false, previewing: false, busy: false, problem: null, ...over })

describe('Versions & changes: who reads what, the revisions and the pair compared', () => {
  it('the tab reads with the BOM right; its sections ask theirs; the cost needs the grain', () => {
    // B-TH-261: the last tab now that Activity is gone (its thread docks beside every tab).
    expect(STYLE_TABS.indexOf('versions')).toBe(STYLE_TABS.length - 1)
    const all = tabsFor({ view: true, bomView: true } as never)
    expect(all).toContain('versions')
    // owb-pd4 (step 4.2): a reader without the BOM right gets the tab too, with the revisions from the product's own read.
    expect(tabsFor({ view: true, bomView: false } as never)).toContain('versions')
    expect(tabsFor({ view: false, bomView: false } as never)).not.toContain('versions')
    expect(versionsCan(['product.bom.view'])).toEqual({ read: true, changes: false, request: false, release: false, cost: false })
    expect(versionsCan(['product.bom.view', 'product.changes.view', 'product.changes.request', 'product.bom.release', 'money.cost'])).toEqual({ read: true, changes: true, request: true, release: true, cost: true })
  })
  it('compares the released revision with the draft by default, else what the last release changed', () => {
    const rows = VERSIONS.revisions
    expect(defaultPair(rows)).toEqual({ from: REV.r2, to: REV.r3 })
    expect(defaultPair(rows.filter((row) => row.status !== 'DRAFT'))).toEqual({ from: REV.r1, to: REV.r2 })
    expect(defaultPair([rows[0]!])).toBeNull()
    expect(pairIn(rows, { from: REV.r3, to: REV.r3 })).toEqual({ from: REV.r2, to: REV.r3 })
    expect(pairIn(rows, { from: REV.r1, to: REV.r3 })).toEqual({ from: REV.r1, to: REV.r3 })
    expect(pairHeld([rows[0]!], null)).toBe('pair.onlyOne')
    expect(pairHeld(rows, { from: REV.r2, to: REV.r2 })).toBe('pair.same')
    expect(pairHeld(rows, { from: REV.r2, to: REV.r3 })).toBeNull()
  })
  it('the cost difference only with its grain, in money', () => {
    expect(costState(demoCompare({ cost: 'absent' }))).toBe('absent')
    expect(costState(demoCompare({ cost: 'held' }))).toBe('held')
    expect(costState(demoCompare())).toBe('shown')
    const money = moneyOf('EUR', 'it')
    const lines = costLines(demoCompare().cost!, money)
    expect(lines[0]!.after!.fields.material).toBe(money('196.80'))
    expect(lines[0]!.after!.sizes!['52']).toBe('295.70')
    expect(moneyOf('EUR', 'en')('7.30')).toBe(sums('€ 7.30'))
  })
  it("the style's requests and orders as one table, newest first, a person as You or A colleague", () => {
    const lines = changeLines({ requests: STYLE_REQUESTS, orders: STYLE_ORDERS, complete: true }, '/w/DEMO', 'nobody')
    expect(lines).toHaveLength(STYLE_REQUESTS.length + STYLE_ORDERS.length)
    expect([...lines].map((line) => line.at)).toEqual([...lines].map((line) => line.at).sort().reverse())
    expect(lines.every((line) => line.href.startsWith('/w/DEMO/products/changes/'))).toBe(true)
    expect(lines.filter((line) => line.kind === 'order').every((line) => line.raisedBy.key === 'person.other')).toBe(true)
  })
  it('Release more only for a revision released for some cells, and only with the release right', () => {
    expect(mayWiden(RELEASED_PART, { release: true })).toBe(true)
    expect(mayWiden(RELEASED_PART, { release: false })).toBe(false)
    expect(mayWiden({ ...RELEASED_PART, scope: { ...RELEASED_PART.scope!, whole: true } }, { release: true })).toBe(false)
    expect(releasedText(RELEASED_PART)).toEqual({ colourways: 'NERO, ANTR', sizes: '46, 48, 50, 52, 54, 56', cells: 12 })
  })
})

describe('the Release modal on the gate', () => {
  it('every item in the design order; W1 findings in the studio words, the rest in ours; Fix to the right place', () => {
    const gate = demoGate()
    const views = itemViews(gate, { bom: demoBom(), routing: demoRouting() }, (item) => fixHref('/w/DEMO', STYLE_ID, REV.r3, item))
    expect(views.map((view) => view.code)).toEqual(GATE_ITEMS)
    const materials = views.find((view) => view.code === 'MATERIALS')!
    expect(materials.findings[0]).toEqual({ ns: 'versions', key: 'finding.MATERIAL_BLOCKED', params: expect.objectContaining({ line: '60 · ZIP-DIV-8' }) })
    expect(materials.fix).toBe(`/w/DEMO/products/styles/${STYLE_ID}?tab=compliance&rev=${REV.r3}`)
    expect(views.find((view) => view.code === 'BOM')!.fix).toBeNull()
    expect(fixHref('/w/DEMO', STYLE_ID, null, { code: 'PRICES', fix: 'materials' })).toBe(`/w/DEMO/products/styles/${STYLE_ID}?tab=bom`)
    expect(fixHref('/w/DEMO', STYLE_ID, null, { code: 'CHANGE_ORDERS', fix: 'changes' })).toBe(`/w/DEMO/products/changes?style=${STYLE_ID}`)
    expect(fixHref('/w/DEMO', STYLE_ID, null, { code: 'SCOPE', fix: 'release' })).toBeNull()
    expect(findingWords({ code: 'SIZE_QUANTITY_MISSING', cell: { lineId: null, column: null, size: '58', colourwayId: null, alternateId: null, stepId: null, recordId: null, field: null } }, { bom: null, routing: null, gate })).toEqual({ ns: 'products', key: 'issue.SIZE_QUANTITY_MISSING', params: expect.objectContaining({ size: '58' }) })
    expect(findingWords({ code: 'CELL_NOT_COVERED', cell: { lineId: null, column: null, size: '58', colourwayId: CW.RED, alternateId: null, stepId: null, recordId: null, field: null } }, { bom: null, routing: null, gate }).params).toMatchObject({ colourway: 'ROSSO', size: '58' })
  })
  it('the completeness score and its tone from what is open, never from the %', () => {
    expect(pctText('87.5', 'it')).toBe('87,5 %')
    expect(pctText(null, 'en')).toBeNull()
    expect(meterTone(demoGate())).toBe('missing')
    expect(meterTone(demoGate({ blocked: false }))).toBe('partial')
  })
  it('the scope: every one listed collapses to every one; the last one unticked is "none", never sent', () => {
    const every = [CW.BLK, CW.ANT, CW.RED]
    const one = togglePick(WHOLE, 'colourway', CW.RED, every)
    expect(one).toEqual({ colourwayIds: [CW.BLK, CW.ANT], sizes: [] })
    expect(togglePick(one, 'colourway', CW.RED, every)).toEqual(WHOLE)
    expect(samePick({ colourwayIds: [CW.ANT, CW.BLK], sizes: [] }, one)).toBe(true)
    expect(pickOf(demoGate())).toEqual(WHOLE)
    const partial = demoGate({ asked: one })
    expect(pickOf(partial)).toEqual(one)
    expect(scopeSay(one, partial)).toEqual({ ns: 'versions', key: 'scope.colourwaysOnlyWaiting', params: { colourways: 'NERO, ANTR', sizes: '', waiting: 'ROSSO' } })
    expect(scopeSay({ colourwayIds: [], sizes: ['46', '48', '50'] }, partial).params).toMatchObject({ sizes: '46–50', waiting: '52–58' })
    expect(scopeSay(WHOLE, partial)).toEqual({ ns: 'versions', key: 'scope.whole' })
    expect(scopeToSend({ pick: one }, demoGate())).toEqual(one)
    expect(scopeToSend({ pick: WHOLE }, demoGate())).toBeNull()
  })
  it('a later release keeps what is released ticked and fixed, and only goes when it adds', () => {
    const gate = demoGate({ mode: 'widen' })
    const choices = scopeChoices(gate, pickOf(gate, 'planned'), { colourways: false, sizes: false })
    expect(choices.colourways.map((choice) => [choice.label, choice.on, choice.fixed])).toEqual([
      ['NERO', true, true],
      ['ANTR', true, true],
      ['ROSSO', false, false],
    ])
    const style = demoStyle()
    expect(releaseGateHeld(ready({ mode: 'widen', pick: pickOf(gate, 'planned') }, gate), style, { release: true })).toEqual({ ns: 'versions', key: 'hold.notWider' })
    expect(releaseGateHeld(ready({ mode: 'widen', pick: { colourwayIds: [], sizes: pickOf(gate, 'planned').sizes } }, gate), style, { release: true })).toBeNull()
  })
  // owr-s4-f10 (the Owner, 2026-12-04): "Release anyway" — only when every blocker may be overridden (NO_CE_CLASS), with the right.
  // owr-s4-ea (BLOCKS.md E1–E4 + F10; the override kit): "Release as is…" past stops that may be passed, to a holder of the override right.
  it('"Release as is…" is offered when every stop may be passed, to a person who holds product.release.override, on a draft', () => {
    const blocked = demoGate()
    const template = blocked.items.flatMap((entry) => entry.findings)[0]!
    const onlyCe = { ...blocked, releasable: false, blockers: [{ ...template, code: 'NO_CE_CLASS' as const, severity: 'BLOCKER' as const }] }
    const both = { ...onlyCe, blockers: [...onlyCe.blockers, { ...template, code: 'NO_STEPS' as const, severity: 'BLOCKER' as const }] }
    const hard = { ...onlyCe, blockers: [...onlyCe.blockers, { ...template, code: 'NO_SCAN_POINT' as const, severity: 'BLOCKER' as const }] }
    const may = { release: true, releaseOverride: true }
    expect(releaseAnywayOf(ready({}, onlyCe), may)).toBe(true)
    expect(releaseAnywayOf(ready({}, both), may)).toBe(true)
    expect(releaseAnywayOf(ready({}, hard), may)).toBe(false)
    expect(releaseAnywayOf(ready({}, onlyCe), { release: true, releaseOverride: false })).toBe(false)
    expect(releaseAnywayOf(ready({}, onlyCe), { release: false, releaseOverride: true })).toBe(false)
    expect(releaseAnywayOf(ready({ mode: 'widen' }, onlyCe), may)).toBe(false)
    expect(releaseAnywayOf(ready(), may)).toBe(false)
    // owr-s4-eb (BLOCKS.md E10): a change order's stop ("Release now") needs product.changes.override; the others product.release.override.
    const ofOrder = { ...onlyCe, blockers: [{ ...template, code: 'CHANGE_ORDER_NOT_APPROVED' as const, severity: 'BLOCKER' as const }] }
    expect(releaseAnywayOf(ready({}, ofOrder), may)).toBe(false)
    expect(releaseAnywayOf(ready({}, ofOrder), { release: true, changesOverride: true })).toBe(true)
    const mixed = { ...ofOrder, blockers: [...ofOrder.blockers, ...onlyCe.blockers] }
    expect(releaseAnywayOf(ready({}, mixed), { release: true, changesOverride: true })).toBe(false)
    expect(releaseAnywayOf(ready({}, mixed), { release: true, changesOverride: true, releaseOverride: true })).toBe(true)
  })
  it('only what may stay empty is missing: the one press is the yes to it; a law, or a thing that is wrong, never is', () => {
    const blocked = demoGate()
    const template = blocked.items.flatMap((entry) => entry.findings)[0]!
    const of = (...codes: string[]) => ({ ...blocked, releasable: false, blockers: codes.map((code) => ({ ...template, code: code as typeof template.code, severity: 'BLOCKER' as const })) })
    const may = { release: true, releaseOverride: true }
    expect(onlyEmpty(ready({}, of('NO_LINES', 'NO_STEPS')), may)).toBe(true)
    expect(onlyEmpty(ready({}, of('NO_LINES', 'NO_CE_CLASS')), may)).toBe(false)
    expect(onlyEmpty(ready({}, of('NO_LINES', 'MATERIAL_BLOCKED')), may)).toBe(false)
    expect(onlyEmpty(ready({}, of('NO_LINES')), { release: true, releaseOverride: false })).toBe(false)
    expect(onlyEmpty(ready({}, of()), may)).toBe(false)
  })
  it('what needs a look stands first; the rest is counted under it; the words are this app\'s, never the check\'s own', () => {
    const views = itemViews(demoGate(), { bom: demoBom(), routing: demoRouting() }, () => null)
    const { look, rest } = sortChecks(views)
    expect([...look, ...rest].map((view) => view.code).sort()).toEqual([...GATE_ITEMS].sort())
    expect(look.every((view) => view.state === 'BLOCKED' || view.state === 'WARNING')).toBe(true)
    expect(rest.every((view) => view.state === 'OK' || view.state === 'NOT_REQUIRED')).toBe(true)
    const said = stopWarnings(emptyGate(), { bom: demoBom(), routing: demoRouting() }, (phrase) => `words of ${phrase.key}`)
    expect(said.map((warning) => [warning.code, /^words of /.test(warning.words)])).toEqual([['NO_LINES', true], ['NO_STEPS', true]])
  })
  it('"Release revision N" is held with the first reason, in order', () => {
    const style = demoStyle()
    expect(releaseGateHeld(ready(), style, { release: false })).toEqual({ ns: 'products', key: 'held.noRelease' })
    expect(releaseGateHeld(ready({ gate: { status: 'loading' } }), style, { release: true })).toEqual({ ns: 'versions', key: 'hold.reading' })
    expect(releaseGateHeld(ready(), style, { release: true })).toEqual({ ns: 'versions', key: 'hold.blocked', params: { item: 'gateItem.MATERIALS' } })
    const passes = demoGate({ blocked: false })
    expect(releaseGateHeld(ready({ none: { colourways: true, sizes: false } }, passes), style, { release: true })).toEqual({ ns: 'versions', key: 'hold.scopeEmpty' })
    expect(releaseGateHeld(ready({ previewing: true }, passes), style, { release: true })).toEqual({ ns: 'versions', key: 'hold.reading' })
    expect(releaseGateHeld(ready({ busy: true }, passes), style, { release: true })).toEqual({ ns: 'products', key: 'held.busy' })
    expect(releaseGateHeld(ready({}, passes), style, { release: true })).toBeNull()
    expect(releaseGateHeld(ready({}, passes), demoStyle({ status: 'ARCHIVED' }), { release: true })).toEqual({ ns: 'products', key: 'held.archived' })
  })
  it('what happens: the studio words, the scope, the open quotes and orders kept on the old revision', () => {
    const effects = effectsOf(demoGate({ blocked: false }), demoStyle(), WHOLE).map((effect) => `${effect.ns}:${effect.key}`)
    expect(effects).toEqual(['products:release.becomes', 'products:release.obsoletes', 'versions:scope.whole', 'versions:effect.drift', 'products:release.frozen'])
  })
  it('a refusal in words: a rule by its code (Changes & versions), else by kind', () => {
    const refusal = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/DRAFT_UNDER_CHANGE_ORDER', message: 'x' }])
    expect(writeFault(refusal)).toEqual({ ns: 'changes', key: 'refusal.DRAFT_UNDER_CHANGE_ORDER' })
    expect(writeFault(new ApiError('conflict', 409, 'version_conflict', 'x'))).toEqual({ ns: 'versions', key: 'fault.moved' })
    expect(writeFault(new ApiError('invalid', 400, 'validation', 'x', null, [{ path: 'body/sizes/1', message: 'x' }]))).toEqual({ ns: 'versions', key: 'fault.scope' })
  })
})

// ---- every word in it and en; every design case draws with no key left -------------------------------------------------------------

const SRC = fileURLToPath(new URL('../../../..', import.meta.url))
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) && !entry.name.includes('.vitest.test.') && entry.name !== 'fixtures.ts' ? [path] : []
  })
}
const ROOTS = ['base', 'ver', 'cmp', 'pair', 'costCmp', 'failed', 'col', 'released', 'chg', 'drift', 'gateCheck', 'gateItem', 'gateWhat', 'gateState', 'finding', 'scope', 'hold', 'effect', 'widen', 'fault', 'wo']
const has = (key: string) =>
  LOCALES.every((locale) => {
    const dictionary = CATALOGUE[locale]['products-versions'] ?? {}
    return key in dictionary || (`${key}_one` in dictionary && `${key}_other` in dictionary)
  })

describe('products-versions: every key the screens name exists in it and en', () => {
  it('literal keys of the owned folders, and the built ones', () => {
    const pattern = new RegExp(`['"\`]((?:${ROOTS.join('|')})\\.[A-Za-z0-9_.]*[A-Za-z0-9_])['"\`]`, 'g')
    const keys = new Set<string>()
    for (const dir of ['areas/products/styles/versions', 'areas/products/styles/release', 'areas/production/work-orders/spec']) for (const file of sources(join(SRC, dir))) for (const match of readFileSync(file, 'utf8').matchAll(pattern)) keys.add(match[1]!)
    const built = [
      ...GATE_ITEMS.flatMap((code) => [`gateItem.${code}`, `gateWhat.${code}`]),
      ...GATE_STATES.map((state) => `gateState.${state}`),
      ...OWN_FINDING_CODES.map((code) => `finding.${code}`),
      ...['both', 'colourwaysOnly', 'sizesOnly'].flatMap((key) => [`scope.${key}`, `scope.${key}Waiting`]),
      ...['versions', 'changes', 'drift', 'released'].map((part) => `failed.${part}`),
      ...['NEWER_RELEASED', 'WITHDRAWN'].map((state) => `wo.newer.${state}`),
      ...['none', 'FINISH_OLD', 'REWORK', 'SCRAP', 'HOLD'].map((kind) => `wo.decision.${kind}`),
      ...['material', 'labour', 'overhead'].map((field) => `costCmp.field.${field}`),
    ]
    expect(keys.size).toBeGreaterThan(80)
    expect([...keys, ...built].filter((key) => !has(key))).toEqual([])
  })
})

const LEFT_KEY = new RegExp(`\\b(?:${ROOTS.join('|')}|refusal|problem|issue|release|held|notice|tab|record|check|size|overview|status)\\.[a-zA-Z]+(?:\\.[a-zA-Z_]+)*\\b`)

function render(screen: DesignScreen<unknown>, model: unknown, locale: (typeof LOCALES)[number]): string {
  const View = screen.view as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
}

describe('every design case of SCR-348 draws in both languages with no key left on screen', () => {
  for (const screen of [versionsScreen] as unknown as DesignScreen<unknown>[]) {
    for (const locale of LOCALES) {
      it(`${screen.screen} in ${locale}: ${screen.cases.length} cases`, () => {
        for (const item of screen.cases) {
          const html = render(screen, item.model, locale).replace(/https?:\/\/[^"\s<]+/g, '').replace(/href="[^"]*"/g, '').replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '')
          expect(html.length, item.id).toBeGreaterThan(200)
          expect(html.match(LEFT_KEY)?.[0] ?? null, `${screen.screen}/${item.id} (${locale})`).toBeNull()
        }
      })
    }
  }
})

// ---- owr-s4-14b item 14 (SP-22 / SP-23; design prod.js:114-131): What changed, the short day, the name on a revision ----------------

const line = (over: Partial<ProductHistoryView['lines'][number]>): ProductHistoryView['lines'][number] => ({ code: 'PRODUCT_CHANGED', subject: null, from: null, to: null, at: '2026-11-26T07:00:00.000Z', source: 'OFFICE', by: 'Olivia Owner', ...over })
const HISTORY: ProductHistoryView = {
  lines: [
    line({ code: 'CHANGE_DONE', from: 'A wider collar', at: '2026-11-26T07:00:00.000Z' }),
    line({ code: 'CHANGE_ASKED', to: 'A wider collar', at: '2026-11-26T06:59:00.000Z', by: 'Sam Sales' }),
    line({ code: 'CE_CLASS', from: 'A', to: 'AA', at: '2026-10-17T10:00:00.000Z' }),
    line({ code: 'NAME', from: 'Seed jacket', to: 'Seed leather jacket', source: 'FLOOR', by: null, at: '2026-10-16T10:00:00.000Z' }),
  ],
  people: [{ id: '0190f0e2-7777-7000-8000-0000000000a1', name: 'Dina Designer' }],
}
const OWNER_HISTORY = { ...HISTORY, costLines: [{ code: 'OTHER_COST' as const, subject: "Agent's commission", from: '6.5', to: '7', currency: 'EUR', at: '2026-11-25T07:00:00.000Z', source: 'OFFICE' as const, by: 'Olivia Owner' }] } as unknown as ProductHistoryView

describe('What changed (prod.js:114-131): the rows, newest first, the owner\'s money lines, 12 and the older ones', () => {
  it('lines and the owner\'s cost lines together, newest first; a cost line is money with the bank icon (prod.js:127)', () => {
    const rows = historyRowsOf(OWNER_HISTORY)
    expect(rows.map((row) => [row.code, row.money])).toEqual([
      ['CHANGE_DONE', false],
      ['CHANGE_ASKED', false],
      ['OTHER_COST', true],
      ['CE_CLASS', false],
      ['NAME', false],
    ])
    expect(historyIcon(rows[2]!)).toBe('bank')
    expect(historyIcon(rows[0]!)).toBe('swap')
    expect(historyIcon(rows[3]!)).toBe('layers')
    // Sam's read: no cost line (the API sends no costLines key without the grain).
    expect(historyRowsOf(HISTORY).some((row) => row.money)).toBe(false)
  })

  it('the newest 12, then "n older lines are kept" (prod.js:130)', () => {
    const many = { lines: Array.from({ length: 15 }, (_, index) => line({ at: `2026-11-${String(10 + index).padStart(2, '0')}T07:00:00.000Z` })), people: [] }
    const { shown, older } = shownRows(historyRowsOf(many))
    expect(shown).toHaveLength(12)
    expect(older).toBe(3)
    expect(shown[0]!.at.startsWith('2026-11-24')).toBe(true)
  })

  it('"what · from → to" (prod.js:128); an ask "its words → Done" (prod.js:182); a cost by its own name, its amounts in money', () => {
    const [done, asked, cost, ce, name] = historyRowsOf(OWNER_HISTORY)
    expect(historyWhat(done!)).toEqual({ key: 'versions.history.code.CHANGE_DONE' })
    expect(historyDetail(done!, 'en')).toEqual([{ text: 'A wider collar' }, { key: 'versions.history.done' }])
    expect(historyDetail(asked!, 'en')).toEqual([{ text: 'A wider collar' }])
    expect(historyDetail(ce!, 'en')).toEqual([{ text: 'A' }, { text: 'AA' }])
    expect(historyWhat(cost!)).toEqual({ text: "Agent's commission" })
    // owr-s4-17 (moved pin): the kit's money since owr-b-10 is the design's eur() (prototype js/sheet.js:8): a whole amount has no ".00"
    expect(historyDetail(cost!, 'en')!.map((words) => ('text' in words ? words.text : words.key)).join(' → ')).toMatch(/^€\s6\.50 → €\s7$/)
    expect(historyDetail({ code: 'SIZED', subject: null, from: 'IN_SIZES', to: 'MADE_TO_MEASURE', currency: null, money: false }, 'en')).toEqual([{ key: 'versions.history.sized.IN_SIZES' }, { key: 'versions.history.sized.MADE_TO_MEASURE' }])
    // owr-s5-f5 (row 8; mat.js:75 `mlog(p, 'CE certificate', 'Check again', 'Checked')`): both values in words, the layers icon.
    expect(historyDetail({ code: 'CE_CHECKED', subject: null, from: 'CHECK_AGAIN', to: 'CHECKED', currency: null, money: false }, 'en')).toEqual([{ key: 'versions.history.ce.CHECK_AGAIN' }, { key: 'versions.history.ce.CHECKED' }])
    expect(historyWhat({ code: 'CE_CHECKED', subject: null })).toEqual({ key: 'versions.history.code.CE_CHECKED' })
    expect(historyIcon({ code: 'CE_CHECKED', money: false })).toBe('layers')
    expect(historyDetail({ code: 'REVISION_RELEASED', subject: '2', from: null, to: null, currency: null, money: false }, 'en')).toEqual([{ key: 'versions.history.detail.REVISION_RELEASED', params: { subject: '2' } }])
    // ONE allow-list: an office person by name, the floor without a person.
    expect(historyWho(name!)).toEqual({ key: 'versions.history.who.FLOOR' })
    expect(historyWho(done!)).toEqual({ text: 'Olivia Owner' })
  })

  it('the dates as the design: a history row "26/11 08:00" (prod.js:128), a revision or an ask "17/10" (prod.js:109, 136)', () => {
    expect(historyWhen('2026-11-26T07:00:00.000Z', 'en')).toBe('26/11 08:00')
    expect(shortDay('2026-10-17T10:00:00.000Z', 'en')).toBe('17/10')
    expect(shortDay('2026-10-17T10:00:00.000Z', 'it')).toBe('17/10')
    expect(shortDay(null, 'en')).toBe('—')
  })

  it('a revision row says the person\'s name where the office reads names (SP-23), else "You" / "A colleague" as before', () => {
    const dina = '0190f0e2-7777-7000-8000-0000000000a1'
    const rows = [{ id: 'r1', revision: 1, status: 'DRAFT' as const, changeNote: null, releasedAt: null, releasedById: null, createdAt: '2026-11-24T08:00:00.000Z', createdById: dina }]
    expect(revisionLinesOfStyle(rows, 'me', peopleOf({ status: 'ready', value: HISTORY }))[0]!.who).toEqual({ name: 'Dina Designer' })
    expect(revisionLinesOfStyle(rows, 'me')[0]!.who).not.toEqual({ name: 'Dina Designer' })
  })

  for (const locale of LOCALES) {
    it(`the card draws in ${locale}: rows, the lock flag on the owner's line, the empty answer, no key left on screen`, () => {
      const draw = (view: ProductHistoryView) =>
        renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'products', 'products-overview', 'products-changes']) }, createElement(HistorySection, { model: { part: { status: 'ready', value: view } } })))
      const html = draw(OWNER_HISTORY)
      expect(html).toContain('Olivia Owner · 26/11 08:00')
      expect(html).toContain('A wider collar')
      expect(html).toContain(CATALOGUE[locale]['products-overview']!['versions.history.onlyYou'] as string)
      expect(html).not.toMatch(/versions\.history\./)
      const empty = draw({ lines: [], people: [] })
      expect(empty).toContain(CATALOGUE[locale]['products-overview']!['versions.history.none'] as string)
    })
  }
})
