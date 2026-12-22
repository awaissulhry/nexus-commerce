import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createApiClient, type ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { LIST_PAGES, recordAddress } from '../../../lib/records/record-links'
import { OFFICE_PAGES } from '../../../shell/nav/office-nav'
import { SCRAP_APPROVAL_STATES, SCRAP_REFUSAL_REASONS } from '@nexus/factory-domain/production/scrap/approval'
import { answerOverLimit, approveReduction, askReplacement, getScrap, refuseReduction } from './api'
import { canAs, ME, REDUCTIONS, ROWS, WAITING_ROW } from './demo/fixtures'
import { designScreen } from './fixtures'
import {
  addressOf,
  addressText,
  askOf,
  approvable,
  csvOf,
  decideHeld,
  leftToReplace,
  materialsText,
  moneyText,
  noHeld,
  overLimitProblem,
  pareto,
  periodApplies,
  periodFrom,
  reductionOf,
  replaceBody,
  replaceHeld,
  SCRAP_BAR,
  SCRAP_VIEWS,
  TILES,
  viewAddress,
  tileValue,
  waitsForAnswer,
  writeProblem,
} from './model'
import { rightRef } from '../../../lib/i18n/rights'

/**
 * Production › Scrap & rework (SCR-140; B-W2a-60): the pure rules (the address, the saved views over the rows read, the
 * pareto with its cumulative share, what Approve N reaches and why a decision is held — never one's own request —, what
 * is left to replace and why Replace is held, the request it sends, refusals in our words, money only with the cost
 * grain), the calls as the API of B-W2a-13 takes them, the page in the map, and every design case drawn in Italian and
 * English with no message key or placeholder left on screen.
 */

const address = (query = '') => addressOf(new URLSearchParams(query))

/** The calls a client made: the method, the address, the body and the key. */
function recorder(answers: Record<string, unknown>) {
  const calls: Array<{ method: string; url: string; body: unknown; key: string | null }> = []
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const headers = new Headers(init?.headers)
    calls.push({ method: init?.method ?? 'GET', url, body: init?.body ? JSON.parse(String(init.body)) : undefined, key: headers.get('idempotency-key') })
    const path = new URL(url, 'http://x').pathname
    const answer = Object.entries(answers).find(([prefix]) => path.endsWith(prefix))?.[1] ?? {}
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  const api: ApiClient = createApiClient({ baseUrl: '/api', fetch: fetchFn, csrfToken: () => 'csrf' })
  return { api, calls }
}

describe('scrap & rework: address and saved views', () => {
  it('reads and writes its address', () => {
    expect(address('view=approve&period=7&kind=SCRAP&by=operation&group=CQ&q=wo&open=rework:0190f0e2-2727-7000-8000-000000000001')).toEqual({
      view: 'approve',
      period: '7',
      kind: 'SCRAP',
      by: 'operation',
      group: 'CQ',
      q: 'wo',
      open: 'rework:0190f0e2-2727-7000-8000-000000000001',
      replace: null,
      downgrade: null,
      f: '',
    })
    expect(address('view=x&period=1&kind=y&by=z&open=nonsense')).toMatchObject({ view: 'all', period: '30', kind: null, by: 'reason', open: null })
    expect(addressText(address())).toBe('')
    expect(addressText({ ...address(), view: 'today', group: 'STAIN' })).toBe('?view=today&group=STAIN')
    expect(periodFrom('all', 0)).toBeNull()
    expect(periodFrom('7', Date.parse('2026-10-30T00:00:00Z'))).toBe('2026-10-23T00:00:00.000Z')
    expect(SCRAP_VIEWS).toEqual(['all', 'today', 'rework', 'overLimit', 'approve', 'recuts', 'second'])
  })

  it('the tiles in figures; second quality is W2b (—)', () => {
    expect(TILES.map((tile) => tileValue(tile.id, { scrapToday: 3, reworkOpen: 1, recutsToCut: 1, reductionsToApprove: 2, waitingApproval: 4 }))).toEqual(['3', '1', '4', '2', '1', '—'])
    expect(tileValue('scrapToday', null)).toBe('—')
  })
})

describe('N33: the filter bar, and every filter asked of the API', () => {
  const NOW = Date.parse('2026-10-30T10:00:00Z')
  const STYLE = '0195f0c0-0000-7000-8000-000000000001'
  const PARTY = '0195f0c0-0000-7000-8000-000000000002'
  const list = (query: string) => askOf(address(query), NOW).list

  it('an older link shows in the bar, and a change of the bar leaves no older form beside it', () => {
    const old = address(`kind=REWORK&party=${PARTY}`)
    expect(SCRAP_BAR.term(old)).toBe(`customer:${PARTY};kind:REWORK`)
    const next = { ...old, ...SCRAP_BAR.change(old, `customer:${PARTY};kind:SCRAP,REWORK;reason:STAIN,HOLE`) }
    expect(addressText(next)).toBe(`?party=${PARTY}&f=${encodeURIComponent('kind:SCRAP,REWORK;reason:STAIN,HOLE')}`)
    expect(address(addressText(next).slice(1))).toEqual(next)
  })

  it('Second quality alone is that tile; another tile drops the kind and the chart’s bar, and keeps the rest', () => {
    expect({ ...address(), ...SCRAP_BAR.change(address(), 'kind:SECOND') }).toMatchObject({ view: 'second', f: '' })
    expect(SCRAP_BAR.term(address('view=second'))).toBe('kind:SECOND')
    const from = address(`group=STAIN&f=${encodeURIComponent('kind:REWORK;operation:CQ')}`)
    expect({ ...from, ...viewAddress(from, 'approve') }).toMatchObject({ view: 'approve', f: 'operation:CQ', group: null, kind: null })
  })

  it('the view, a bar of the chart, the search and the period go to the API; the chart and the tiles read without the bar', () => {
    expect(list('')).toEqual({ from: '2026-09-30T10:00:00.000Z', f: undefined, view: undefined, q: undefined })
    expect(list('view=today&q=hole')).toMatchObject({ view: 'today', q: 'hole' })
    expect(list('group=STAIN').f).toBe('reason:STAIN')
    expect(list('by=operation&group=CQ').f).toBe('operation:CQ')
    expect(list(`by=style&group=${STYLE}&f=kind:SCRAP`).f).toBe(`kind:SCRAP;product:${STYLE}`)
    expect(address('by=style&group=DEMO').group).toBeNull()
    const pressed = askOf(address('group=STAIN&f=kind:SCRAP'), NOW)
    expect(pressed.chart.f).toBe('kind:SCRAP')
    // Second quality's tile takes the chart's bar away when pressed: its number is asked without it, its rows with it.
    expect(pressed.second.f).toBe('kind:SCRAP')
    expect(pressed.secondPressed?.f).toBe('kind:SCRAP;reason:STAIN')
    expect(askOf(address('f=kind:SCRAP&q=hole'), NOW)).toMatchObject({ second: { f: 'kind:SCRAP', q: 'hole' }, secondPressed: null })
  })

  it('a kind a tile can never show leaves that tile', () => {
    expect(SCRAP_BAR.change(address('view=rework'), 'kind:SCRAP')).toMatchObject({ view: 'all', f: 'kind:SCRAP' })
    expect(SCRAP_BAR.change(address('view=today'), 'kind:SECOND')).toMatchObject({ view: 'second', f: '' })
    expect(SCRAP_BAR.change(address('view=recuts'), 'kind:REWORK')).not.toHaveProperty('view')
  })

  it('open work is every date’s, and a day picked in the bar says its own days', () => {
    expect(['rework', 'overLimit', 'approve', 'recuts', 'today', 'all'].map((view) => periodApplies(address(`view=${view}`)))).toEqual([false, false, false, false, true, true])
    expect(list('view=rework').from).toBeNull()
    expect(askOf(address('view=rework'), NOW).second.from).toBe('2026-09-30T10:00:00.000Z')
    expect(list('f=date:last-week').from).toBeNull()
  })
})

describe('the pareto', () => {
  it('sums pieces per reason, largest first, with the cumulative share', () => {
    const bars = pareto(ROWS, 'reason', 'en')
    // Stain 2 + 1 + 1 = 4, Open seam 3 + 1 = 4, Wrong cut 1, Hole 1 → 10 pieces.
    expect(bars.map((bar) => [bar.label, bar.pieces, bar.cumulative])).toEqual([
      ['Open seam', 4, 40],
      ['Stain', 4, 80],
      ['Hole in the leather', 1, 90],
      ['Wrong cut', 1, 100],
    ])
    expect(pareto(ROWS, 'reason', 'it')[1]!.label).toBe('Macchia')
    expect(pareto(ROWS, 'style', 'en').map((bar) => bar.label)).toEqual(['DEMO-JKT-01', 'DEMO-PNT-02'])
    // More groups than the top: the rest together.
    expect(pareto(ROWS, 'reason', 'en', 2).map((bar) => [bar.key, bar.pieces])).toEqual([
      ['SEAM_OPEN', 4],
      ['STAIN', 4],
      ['', 2],
    ])
  })
})

describe('approve and replace', () => {
  it('Approve reaches only open lower quantities someone else asked; my own is held with why', () => {
    const planner = canAs('planner')
    expect(reductionOf(ROWS[1]!, REDUCTIONS)?.id).toBe(REDUCTIONS[0]!.id)
    expect(decideHeld(REDUCTIONS[0]!, planner, ME, false)).toEqual({ key: 'held.ownAsk' })
    expect(decideHeld(REDUCTIONS[1]!, planner, ME, false)).toBeNull()
    expect(decideHeld(REDUCTIONS[1]!, canAs('inspector'), ME, false)).toEqual({ key: 'held.permission', params: { right: rightRef('production.scrap.approve') } })
    expect(decideHeld(null, planner, ME, false)).toEqual({ key: 'held.noReduction' })
    expect(approvable(ROWS, REDUCTIONS, planner, ME).map((row) => row.id)).toEqual([REDUCTIONS[1]!.id])
  })

  it('what is left to replace, why Replace is held, and the request it sends', () => {
    const manager = canAs('manager')
    expect(leftToReplace(ROWS[0]!)).toBe(1)
    expect(leftToReplace(ROWS[3]!)).toBe(0)
    const draft = { kind: 'RECUT' as const, quantity: '1', reason: 'Stained beyond cleaning' }
    expect(replaceHeld(ROWS[0]!, draft, manager, false)).toBeNull()
    expect(replaceHeld(ROWS[0]!, { ...draft, quantity: '2' }, manager, false)).toEqual({ key: 'replace.held.quantity', params: { max: 1 } })
    expect(replaceHeld(ROWS[0]!, { ...draft, reason: 'x' }, manager, false)).toEqual({ key: 'held.reason' })
    expect(replaceHeld(ROWS[3]!, draft, manager, false)).toEqual({ key: 'replace.held.covered' })
    expect(replaceHeld(ROWS[4]!, draft, manager, false)).toEqual({ key: 'replace.held.notOpen', params: { number: 'WO-26-0036', status: 'COMPLETED' } })
    expect(replaceHeld(ROWS[5]!, draft, manager, false)).toEqual({ key: 'replace.held.rework' })
    expect(replaceHeld(ROWS[0]!, draft, canAs('inspector'), false)).toEqual({ key: 'held.permission', params: { right: rightRef('production.scrap') } })
    expect(replaceBody(ROWS[0]!, draft)).toEqual({ kind: 'RECUT', quantity: 1, reason: 'Stained beyond cleaning', part: null, sourceScanId: ROWS[0]!.source.id })
    expect(replaceBody(ROWS[1]!, draft)).toMatchObject({ part: 'sleeve' })
    expect(replaceBody(ROWS[6]!, { ...draft, kind: 'REDUCE' })).toEqual({ kind: 'REDUCE', quantity: 1, reason: 'Stained beyond cleaning', part: null, reworkOrderId: ROWS[6]!.source.id })
  })

  it('refusals in our words', () => {
    const refused = (path: string) => new ApiError('conflict', 409, 'refused', 'English', null, [{ path, message: 'English' }])
    expect(writeProblem(refused('refusal/MORE_THAN_SCRAPPED'))).toEqual({ key: 'problem.moreThanScrapped' })
    expect(writeProblem(refused('refusal/SELF_DECISION'))).toEqual({ key: 'problem.selfDecision' })
    expect(writeProblem(refused('refusal/WORK_ORDER_NOT_OPEN'))).toEqual({ key: 'problem.notOpen' })
    expect(writeProblem(refused('version'))).toEqual({ key: 'problem.changed' })
  })

  it('money only by the cost grain; leather per lot and hide; the CSV names no person', () => {
    expect(moneyText(18060, 'EUR', 'it')).toMatch(/180,60/)
    expect(moneyText(undefined, 'EUR', 'it')).toBe('—')
    expect(materialsText(ROWS[0]!, 'en')).toBe('DEMO-LOT-0101 / DEMO-HD-0001 86 ft²')
    const without = csvOf(ROWS, ['h'], 'en', false)
    expect(without).not.toMatch(/361\.20|EUR/)
    expect(csvOf(ROWS, ['h'], 'en', true)).toMatch(/361\.20,EUR/)
    expect(without).not.toMatch(/Esempio|Prova/)
  })
})

describe('the calls', () => {
  it('reads the period, asks a recut, approves and refuses with their keys', async () => {
    const reduction = REDUCTIONS[1]!
    const { api, calls } = recorder({
      '/production/scrap': { rows: ROWS, tiles: { scrapToday: 3, reworkOpen: 1, recutsToCut: 1, reductionsToApprove: 2 } },
      '/production/replacements': { replacement: { ...reduction, kind: 'RECUT' } },
      '/approve': { replacement: { ...reduction, status: 'APPROVED' } },
      '/refuse': { replacement: { ...reduction, status: 'REFUSED' } },
    })
    expect((await getScrap(api, { from: '2026-10-01T00:00:00.000Z' })).rows).toHaveLength(7)
    expect(calls[0]!.url).toContain('limit=500')
    expect(calls[0]!.url).toContain('from=2026-10-01')
    await askReplacement(api, replaceBody(ROWS[1]!, { kind: 'RECUT', quantity: '1', reason: 'Wrong cut' }), 'key-1')
    expect(calls[1]).toMatchObject({ method: 'POST', key: 'key-1', body: { kind: 'RECUT', quantity: 1, reason: 'Wrong cut', part: 'sleeve', sourceScanId: ROWS[1]!.source.id } })
    await askReplacement(api, replaceBody(ROWS[1]!, { kind: 'REDUCE', quantity: '1', reason: 'Accepted short' }), 'key-2')
    expect(calls[2]!.body).toEqual({ kind: 'REDUCE', quantity: 1, reason: 'Accepted short', sourceScanId: ROWS[1]!.source.id })
    await approveReduction(api, reduction.id, { version: 1 }, 'key-3')
    expect(calls[3]).toMatchObject({ method: 'POST', key: 'key-3', body: { version: 1 } })
    await refuseReduction(api, reduction.id, { version: 1, note: 'The customer wants all of them' }, 'key-4')
    expect(calls[4]).toMatchObject({ body: { version: 1, note: 'The customer wants all of them' } })
  })
})

describe('a report over the site’s limit: yes or no', () => {
  const list = (query: string) => askOf(address(query), Date.parse('2026-10-30T10:00:00Z')).list
  const refused = (code: string) => new ApiError('conflict', 409, 'refused', 'English', null, [{ path: `refusal/${code}`, message: 'English' }])

  it('its tile asks only the waiting reports, whenever they were made', () => {
    expect(list('view=overLimit')).toMatchObject({ approval: 'WAITING', from: null })
    expect(list('view=overLimit').view).toBeUndefined()
    expect(list('').approval).toBeUndefined()
  })

  it('a report waits by its own state; a rework never does', () => {
    expect(waitsForAnswer(WAITING_ROW)).toBe(true)
    expect(waitsForAnswer({ ...WAITING_ROW, approval: { ...WAITING_ROW.approval!, state: 'APPROVED' } })).toBe(false)
    expect(ROWS.some(waitsForAnswer)).toBe(false)
  })

  it('a no needs its reason, and "Something else" needs words too', () => {
    expect(noHeld({ reason: null, note: 'x' })).toEqual({ key: 'overLimit.held.reason' })
    expect(noHeld({ reason: 'WRONG_COUNT', note: '' })).toBeNull()
    expect(noHeld({ reason: 'OTHER', note: '  ' })).toEqual({ key: 'overLimit.held.note' })
    expect(noHeld({ reason: 'OTHER', note: 'Kept for a test' })).toBeNull()
  })

  it('one’s own report, one answered or corrected meanwhile: said in its own words', () => {
    expect(overLimitProblem(refused('SELF_DECISION'))).toEqual({ key: 'overLimit.problem.own' })
    expect(overLimitProblem(refused('DECIDED_ALREADY'))).toEqual({ key: 'overLimit.problem.answered' })
    expect(overLimitProblem(refused('SCAN_VOIDED'))).toEqual({ key: 'overLimit.problem.corrected' })
    expect(overLimitProblem(new ApiError('forbidden', 403, 'no', 'English', null, []))).toEqual({ key: 'problem.forbidden' })
  })

  it('the yes and the no go to the report’s own address, once each by its key', async () => {
    const { api, calls } = recorder({ '/approve': { scanId: WAITING_ROW.source.id }, '/refuse': { scanId: WAITING_ROW.source.id } })
    await answerOverLimit(api, WAITING_ROW.source.id, { yes: true }, 'key-1')
    await answerOverLimit(api, WAITING_ROW.source.id, { yes: false, reason: 'WRONG_COUNT', note: ' ' }, 'key-2')
    await answerOverLimit(api, WAITING_ROW.source.id, { yes: false, reason: 'OTHER', note: ' Kept for a test ' }, 'key-3')
    expect(calls.map((call) => [call.url.replace(/^.*\/over-limit\//, ''), call.key, call.body])).toEqual([
      [`${WAITING_ROW.source.id}/approve`, 'key-1', {}],
      [`${WAITING_ROW.source.id}/refuse`, 'key-2', { reason: 'WRONG_COUNT' }],
      [`${WAITING_ROW.source.id}/refuse`, 'key-3', { reason: 'OTHER', note: 'Kept for a test' }],
    ])
  })

  it('has its words in both languages: every state and every reason', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['scrap']).scrap ?? {})
      for (const key of [...SCRAP_APPROVAL_STATES.map((state) => `overLimit.state.${state}`), ...SCRAP_REFUSAL_REASONS.map((reason) => `overLimit.reason.${reason}`)]) expect(t(key), `${locale}: ${key}`).not.toBe(key)
    }
  })
})

describe('the page in the map', () => {
  it('is built; a rework order opens in its row', () => {
    expect(OFFICE_PAGES.has('/production/scrap')).toBe(true)
    expect(LIST_PAGES['/production/scrap']).toBe('/production/scrap')
    expect(recordAddress({ type: 'ReworkOrder', id: 'r1' }, OFFICE_PAGES)).toBe('/production/scrap?open=rework:r1')
  })
})

const LEFT_KEY = /\b(?:kind|view|tile|tiles|col|list|page|common|live|held|notice|problem|item|replace|replacement|approval|pareto|period|rework|bulk|csv|recut|overLimit)\.[a-zA-Z_]+(?:\.[a-zA-Z_]+)*\b/
const LEFT_PLACEHOLDER = /\{[a-zA-Z]+\}/
const SAID = /\b(?:production\.[a-z.]+|workorders\.[a-z.]+|money\.cost)\b/g

function render(model: unknown, locale: (typeof LOCALES)[number]): string {
  const View = designScreen.view as ComponentType<{ model: unknown }>
  return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'lists', 'records', 'scrap']) }, createElement(View, { model })))
}

describe('every design case draws in both languages with no key left on screen', () => {
  it(`${designScreen.screen}: ${designScreen.cases.length} cases × it, en`, () => {
    for (const item of designScreen.cases as unknown as DesignScreen<unknown>['cases']) {
      for (const locale of LOCALES) {
        const html = render(item.model, locale).replace(SAID, '')
        expect(html.length, item.id).toBeGreaterThan(200)
        expect(html.match(LEFT_KEY)?.[0] ?? null, `${item.id} (${locale})`).toBeNull()
        expect(html.match(LEFT_PLACEHOLDER)?.[0] ?? null, `${item.id} (${locale}) placeholder`).toBeNull()
      }
    }
  })

  it('has words for every view, period, tile, kind, rework and replacement state in both languages', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['scrap']).scrap ?? {})
      const has = (key: string, count?: number) => expect(t(key, count === undefined ? undefined : { count }), `${locale}: ${key}`).not.toBe(key)
      for (const view of SCRAP_VIEWS) has(`view.${view}`)
      for (const period of ['7', '30', '90', 'all']) has(`period.${period}`)
      for (const tile of TILES) has(`tile.${tile.id}`)
      for (const kind of ['SCRAP', 'REWORK']) {
        has(`kind.${kind}`)
        has(`item.title.${kind}`, 2)
      }
      for (const status of ['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED']) has(`rework.${status}`)
      for (const status of ['OPEN', 'APPROVED', 'REFUSED', 'DONE', 'CANCELLED']) {
        has(`replacement.status.${status}`)
        has(`approval.${status}`)
      }
      for (const kind of ['RECUT', 'REDUCE']) {
        has(`replacement.kind.${kind}`)
        has(`replace.go.${kind}`)
        has(`notice.asked.${kind}`, 1)
      }
      for (const dimension of ['reason', 'operation', 'style']) has(`pareto.by.${dimension}`)
    }
  })
})
