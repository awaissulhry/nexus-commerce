import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BRAND_ROUND_STATUSES, STYLE_STAGES } from '@nexus/factory-domain/sales/portal-samples/rules'
import { SCAN_STATES } from '@nexus/factory-domain/product/techpack/scan'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { RoundRead, WaitingRead } from './api'
import { designScreen } from './fixtures'
import { addressOf, addressQuery, answerProblem, answerRefusal, commentNeeded, decisionHeld, decisionTitle, decisionsOf, dueStateOf, neighbourOf, NS, requestHeld, roundsShown, samplesBandOf, trackingText } from './model'
// N33: the two filter bars' address.
import { PORTAL_SAMPLE_ROUNDS_FILTERS, PORTAL_SAMPLE_STYLES_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { termToAsk, withRoundsTerm, withStylesTerm, type SamplesAddress } from './model'
// B-TH-253: the Projects block; B-TH-073: a style and a round discussed on their own pages.
import { discussHref, projectBlockOf } from './model'

/**
 * SCR-225 › the brand's Samples & tech packs (B-W2b-262), pure: the address, the waiting rows' due, the decision's rules
 * (the same as Home's pop-up and the Approve link: words with comments and with a rejection; held for a preview, the role,
 * offline, the request's own state), the tracking line, the two filter bars' address (N33), the band — and every design case drawn in
 * Italian and English with no raw key, made-up data only.
 */

const id = (n: number) => `0190f0e2-1950-7000-8000-${String(n).padStart(12, '0')}`
const t = createTranslator('en', CATALOGUE.en[NS] ?? {})

describe('the address', () => {
  it('keeps only ids it can read and writes them back', () => {
    const params = new URLSearchParams(`decide=${id(1).toUpperCase()}&style=nope`)
    expect(addressOf(params)).toEqual({ decide: id(1), style: null, f: '', f2: '' })
    expect(addressQuery({ decide: id(1), style: id(2), f: '', f2: '' })).toBe(`?style=${id(2)}&decide=${id(1)}`)
    expect(addressQuery({ decide: null, style: null, f: '', f2: '' })).toBe('')
  })
})

describe('N33 — the two bars’ address', () => {
  const none: SamplesAddress = { decide: null, style: null, f: '', f2: '' }

  it('reads the rounds’ term from f and the styles’ from f2, and writes them back', () => {
    const address = addressOf(new URLSearchParams(`f=${encodeURIComponent('status:WAITING;due:late')}&f2=stage:FIT&decide=${id(1)}`))
    expect(address).toEqual({ decide: id(1), style: null, f: 'status:WAITING;due:late', f2: 'stage:FIT' })
    expect(addressOf(new URLSearchParams(addressQuery(address)))).toEqual(address)
    expect(withStylesTerm(address, 'season:FW27')).toEqual({ ...address, f2: 'season:FW27' })
  })

  it('a style row opened stays the page’s own (?style=), beside the rounds bar: a change of either keeps the other', () => {
    const opened: SamplesAddress = { ...none, style: id(2), f: 'status:WAITING' }
    expect(withRoundsTerm(opened, 'kind:FIT')).toEqual({ ...opened, f: 'kind:FIT' })
    expect(withRoundsTerm(opened, '')).toEqual({ ...opened, f: '' })
    expect(withStylesTerm(opened, 'stage:FIT')).toEqual({ ...opened, f2: 'stage:FIT' })
    expect(addressQuery(opened)).toBe(`?style=${id(2)}&f=status%3AWAITING`)
  })

  it('the designed line of one style’s rounds stays: "Rounds of X", "N of M", Show every round', () => {
    const view = readFileSync(new URL('view/SamplesView.tsx', import.meta.url), 'utf8')
    for (const key of ['rounds.only', 'rounds.countOf', 'rounds.showAll', 'rounds.noneOf']) expect(view, key).toContain(`t('${key}'`)
    expect(view).toContain('filter={model.roundsFilter ?? null}')
    expect(view).toContain('filter={model.stylesFilter ?? null}')
  })

  it('asks the server only a term its list knows (an old link’s unknown filter: its grid says so, the page still reads)', () => {
    expect(termToAsk(PORTAL_SAMPLE_ROUNDS_FILTERS, '')).toBeUndefined()
    expect(termToAsk(PORTAL_SAMPLE_ROUNDS_FILTERS, `status:WAITING;product:${id(2)}`)).toBe(`status:WAITING;product:${id(2)}`)
    expect(termToAsk(PORTAL_SAMPLE_ROUNDS_FILTERS, 'decision:APPROVED')).toBeUndefined()
    expect(termToAsk(PORTAL_SAMPLE_STYLES_FILTERS, 'season:FW27;needsYou:yes')).toBe('season:FW27;needsYou:yes')
    expect(termToAsk(PORTAL_SAMPLE_STYLES_FILTERS, 'status:WAITING')).toBeUndefined()
  })
})

describe('what waits and the decision', () => {
  it('words the due as the ActionList draws it', () => {
    const now = Date.parse('2026-11-10T10:00:00Z')
    expect(dueStateOf('2026-11-09T10:00:00Z', now)).toBe('overdue')
    expect(dueStateOf('2026-11-10T20:00:00Z', now)).toBe('today')
    expect(dueStateOf('2026-11-12T10:00:00Z', now)).toBe('soon')
    expect(dueStateOf('2026-11-20T10:00:00Z', now)).toBe('later')
    expect(dueStateOf('nope', now)).toBe('none')
  })

  it('asks words with comments and with a rejection, as the API does', () => {
    expect(decisionsOf({ may: { answer: true, withChanges: true } })).toEqual(['APPROVED', 'APPROVED_WITH_CHANGES', 'REFUSED'])
    expect(decisionsOf({ may: { answer: true, withChanges: false } })).toEqual(['APPROVED', 'REFUSED'])
    expect(answerProblem(null, '')).toEqual({ key: 'decide.problem.choose', field: 'decision' })
    expect(answerProblem('REFUSED', '  ')).toEqual({ key: 'decide.problem.why', field: 'comment' })
    expect(answerProblem('APPROVED_WITH_CHANGES', '')).toEqual({ key: 'decide.problem.what', field: 'comment' })
    expect(answerProblem('APPROVED', 'x'.repeat(4001))).toEqual({ key: 'decide.problem.long', field: 'comment' })
    expect(answerProblem('APPROVED', '')).toBeNull()
    expect(commentNeeded('APPROVED')).toBe(false)
    expect(answerRefusal('conflict')).toEqual({ key: 'decide.problem.changed', reload: true })
    expect(answerRefusal('not_found')).toMatchObject({ gone: true })
    expect(answerRefusal(null).key).toBe('decide.problem.failed')
  })

  it('holds the signature with the first reason: preview, role (naming the admins), offline, busy, unread, the request', () => {
    const open = { may: { answer: true, withChanges: true }, request: { status: 'OPEN' as const } }
    const base = { preview: false, mayApprove: true, offline: false, busy: false, page: open as never, admins: ['Paolo Esempio'] }
    expect(decisionHeld({ ...base, preview: true, mayApprove: false })).toEqual({ key: 'held.preview' })
    expect(decisionHeld({ ...base, mayApprove: false })).toEqual({ key: 'held.mayApproveAsk', params: { admins: 'Paolo Esempio' } })
    expect(decisionHeld({ ...base, mayApprove: false, admins: [] })).toEqual({ key: 'held.mayApprove' })
    expect(decisionHeld({ ...base, offline: true })).toEqual({ key: 'held.offline' })
    expect(decisionHeld({ ...base, busy: true })).toEqual({ key: 'held.busy' })
    expect(decisionHeld({ ...base, page: null })).toEqual({ key: 'held.reading' })
    expect(decisionHeld(base)).toBeNull()
    expect(requestHeld({ may: { answer: false, withChanges: false }, request: { status: 'REFUSED' } as never })).toBe('held.answered')
    expect(requestHeld({ may: { answer: false, withChanges: false }, request: { status: 'EXPIRED' } as never })).toBe('held.closed')
  })

  it('titles the dialog by the round ("Decide on Fit · round 2") or by the kind and style, and steps through the queue', () => {
    const round = { kind: 'SAMPLE', round: { id: id(1), order: null, kind: 'FIT', roundNo: 2, label: { it: 'Fit · giro 2', en: 'Fit · round 2' } }, style: null } as unknown as WaitingRead
    expect(decisionTitle(round, t, 'en')).toBe('Decide on Fit · round 2')
    const leather = { kind: 'LEATHER', round: null, style: { id: id(2), code: 'BA-JKT-27', name: 'x' } } as unknown as WaitingRead
    expect(decisionTitle(leather, t, 'en')).toBe('Decide on Leather · BA-JKT-27')
    expect(neighbourOf(['a', 'b', 'c'], 'b', 1)).toBe('c')
    expect(neighbourOf(['a', 'b', 'c'], 'a', -1)).toBeNull()
    expect(neighbourOf(['a', 'b'], 'z', 1)).toBe('a')
  })
})

describe('the rows and the band', () => {
  it('writes the tracking line and shows one style’s rounds', () => {
    expect(trackingText({ carrierName: 'Corriere Esempio', trackingNumber: 'CE001', trackingUrl: null, sentAt: null, receivedAt: null })).toBe('Corriere Esempio · CE001')
    expect(trackingText({ carrierName: ' ', trackingNumber: null, trackingUrl: null, sentAt: null, receivedAt: null })).toBeNull()
    expect(trackingText(null)).toBeNull()
    const rounds = [{ id: '1', style: { id: 'a' } }, { id: '2', style: { id: 'b' } }] as unknown as RoundRead[]
    expect(roundsShown(rounds, 'b').map((round) => round.id)).toEqual(['2'])
    expect(roundsShown(rounds, null)).toHaveLength(2)
  })

  it('offers "Decide N waiting samples" only when some wait', () => {
    expect(samplesBandOf({ t, asOf: '10:42', waiting: 3, onDecideFirst: () => undefined, held: null }).actions.map((action) => action.label)).toEqual(['Decide 3 waiting samples'])
    expect(samplesBandOf({ t, asOf: null, waiting: 0, onDecideFirst: () => undefined, held: null }).actions).toEqual([])
  })

  it('who may only look is not asked to decide: a colleague is, and the row opens to look; the order stands beside the round', () => {
    const draw = (id: string) => {
      const entry = designScreen.cases.find((one) => one.id === id)!
      return renderToStaticMarkup(createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
    }
    const [buyer, viewer] = [draw('buyer'), draw('viewer')]
    for (const text of ['In attesa della vostra decisione', 'Decidi', 'Il vostro ordine 1']) expect(buyer).toContain(text)
    for (const text of ['Aspettano il sì di un collega', 'Guarda']) expect(viewer).toContain(text)
    for (const text of ['Decidi', 'Decidete', 'da fare']) expect(viewer).not.toContain(text)
  })

  it('has words for every status, stage and tech pack state in both languages', () => {
    for (const locale of ['it', 'en'] as const) {
      const tr = createTranslator(locale, CATALOGUE[locale][NS] ?? {})
      for (const key of [...BRAND_ROUND_STATUSES.map((status) => `status.${status}`), ...STYLE_STAGES.map((stage) => `stage.${stage}`), ...SCAN_STATES.map((state) => `pack.state.${state}`)]) expect(tr(key), `${locale} ${key}`).not.toBe(key)
    }
  })
})

describe('PR-6 C4 — a mouse click on a row opens what Enter opens, on both grids', () => {
  // ListFrame: `onOpen` is Enter only; without `onRowClick` a click on a row does nothing (list-frame/ListFrame.tsx, `onRowClick`).
  // A click on the row's own buttons, links and its tick box stays theirs (ListFrame's onRowClicked). A real click is the end browser run's.
  const view = readFileSync(new URL('view/SamplesView.tsx', import.meta.url), 'utf8')
  const grid = (type: 'StyleRead' | 'RoundRead', keysOpen: 'styles' | 'rounds'): string => {
    const at = view.indexOf(`<ListFrame<${type}>`)
    expect(at, type).toBeGreaterThan(-1)
    const end = view.indexOf(`keysOpen={model.keysOpen === '${keysOpen}'}`, at)
    expect(end, type).toBeGreaterThan(at)
    return view.slice(at, end)
  }

  it('two grids only: the styles and the rounds', () => {
    expect(view.split('<ListFrame<').length - 1).toBe(2)
  })

  it('styles: Enter and a click both show the style’s rounds (onStyle)', () => {
    const styles = grid('StyleRead', 'styles')
    expect(styles).toContain('onOpen={(row) => actions?.onStyle?.(row)}')
    expect(styles).toContain('onRowClick={(row) => actions?.onStyle?.(row)')
  })

  it('rounds: Enter and a click both run the same opener (decide a waiting round, else open it)', () => {
    const rounds = grid('RoundRead', 'rounds')
    expect(rounds).toContain('onOpen={openRound}')
    expect(rounds).toContain('onRowClick={openRound')
    expect(view).toContain('const openRound = (row: RoundRead): void => (row.waitingRequestId ? actions?.onDecide?.(row.waitingRequestId) : actions?.onOpenRound?.(row))')
  })
})

const KEY = /\b(band|keys|state|held|noAccess|waiting|kind|round|stage|status|styles|pack|rounds|decide|decided)\.[a-zA-Z_-]+/

describe('SCR-225 design cases', () => {
  it('every case draws in Italian and English with no raw key and made-up data only', () => {
    expect(designScreen.cases.length).toBeGreaterThanOrEqual(25)
    for (const locale of ['it', 'en'] as const) {
      for (const entry of designScreen.cases) {
        const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
        expect(html, `${entry.id} (${locale})`).not.toMatch(KEY)
        expect(html, `${entry.id} (${locale})`).toContain('main-content')
        expect(html).not.toMatch(/@(?!example\b)[a-z0-9-]+\.(com|it|eu)\b/)
      }
    }
  })

  it('the Italian page speaks Italian', () => {
    const entry = designScreen.cases.find((item) => item.id === 'buyer')!
    const html = renderToStaticMarkup(createElement(I18nProvider, { locale: 'it', messages: messagesFor('it', ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
    expect(html).toContain('In attesa della vostra decisione')
    expect(html).toContain('I vostri modelli in sviluppo')
    expect(html).toContain('Giri di campionatura')
    expect(html).not.toContain('Waiting for your decision')
    expect(html).not.toContain('Sample rounds')
  })
})

// ---- B-TH-253 (PROJ.portal-F03) and B-TH-073
describe('B-TH-253 — the Projects block and "Discuss"', () => {
  const PROJECT = (n: number, status: 'ACTIVE' | 'ON_HOLD' | 'CLOSED') => ({ id: id(900 + n), number: `PRJ-26-0${10 + n}`, name: `Project ${n}`, status, targetDate: '2026-12-20' })
  const render = (entryId: string, locale: 'it' | 'en' = 'en') => {
    const entry = designScreen.cases.find((item) => item.id === entryId)!
    return renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model: entry.model })))
  }

  it('no block without the right (projects null or absent) or with none going; the open ones in the API’s order, each opening its page', () => {
    expect(projectBlockOf(null, '/p/X')).toBeNull()
    expect(projectBlockOf({}, '/p/X')).toBeNull()
    expect(projectBlockOf({ projects: null }, '/p/X')).toBeNull()
    expect(projectBlockOf({ projects: [] }, '/p/X')).toBeNull()
    expect(projectBlockOf({ projects: [PROJECT(1, 'CLOSED')] }, '/p/X')).toBeNull()
    const rows = projectBlockOf({ projects: [PROJECT(1, 'ACTIVE'), PROJECT(2, 'ON_HOLD'), PROJECT(3, 'CLOSED')] }, '/p/X')!
    expect(rows.map((row) => row.name)).toEqual(['Project 1', 'Project 2'])
    expect(rows[0]).toMatchObject({ href: `/p/X/projects/${id(901)}`, status: 'ACTIVE', targetDate: '2026-12-20' })
    // The office's project number never travels to the view.
    expect(JSON.stringify(rows)).not.toMatch(/PRJ-/)
  })

  it('on screen: the block by name with its status and target date; none without the right; never the office number', () => {
    const html = render('th-253-projects')
    expect(html).toContain('Projects')
    expect(html).toContain('Touring jacket, new colours')
    expect(html).toContain('On hold')
    expect(html).toContain('Target date')
    expect(html).not.toContain('Spring range')
    expect(html).not.toMatch(/PRJ-\d{2}-\d{3}/)
    expect(render('th-253-no-projects')).not.toContain('Touring jacket, new colours')
    expect(render('buyer')).not.toContain('fw-psmp-projects')
    expect(render('th-253-projects', 'it')).toContain('Progetti')
  })

  it('B-TH-073: a style and a round open their own conversation page', () => {
    expect(discussHref('/p/X', 'Style', 's1')).toBe('/p/X/open/Style/s1#messages')
    expect(discussHref('/p/X', 'SampleRound', 'r1')).toBe('/p/X/open/SampleRound/r1#messages')
  })
})
