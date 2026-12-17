import { createElement, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { createScopedTranslator, messagesFor } from '../../../lib/i18n/messages'
import { LOCALES } from '../../../lib/i18n/locales'
import { I18nProvider } from '../../../lib/i18n/provider'
import { qualityCan } from '../../quality/_shared/model'
import type { ApiClient } from '../../../lib/api/client'
import { countEntries, listEntries, type Entry, type EntryDetail } from './api'
import { designScreen as listScreen, detailOf, ENTRIES, RELEASES, REVERSAL_ID, DEMO_LOT_ID, TRACE, TRACE_NOTHING_LEFT } from './fixtures'
import { designScreen as entryScreen } from './record/fixtures'
import {
  actionHeld,
  addressState,
  addressText,
  blankDraft,
  canTrace,
  concernSummary,
  countsQuery,
  dayInstant,
  draftProblems,
  evidenceSubject,
  nextAction,
  REGISTER_BAR,
  registerCsv,
  sourceLink,
  splitCodes,
  viewQuery,
  // B-TH-267
  MERGED_TABS,
  RECORD_TABS,
  tabOf,
} from './model'
// B-TH-267: the register entry on RecordFrame (tabs 5 → 4, the docked thread).
import { readFileSync } from 'node:fs'
import { textOf } from '../../../lib/record-thread/parts/testing'

const params = (query: string) => new URLSearchParams(query)
const row = (n: number) => ENTRIES.find((entry) => entry.reference.endsWith(String(n).padStart(4, '0')))!
const en = createScopedTranslator('en', messagesFor('en', ['register', 'quality']), 'register')
const MANAGE = qualityCan(['compliance.register.view', 'compliance.register.manage'])
const VIEW_ONLY = qualityCan(['compliance.register.view'])

describe('views, filters and the address (N33)', () => {
  it('reads ?view= first, then an older link’s own words (Today links ?status=OPEN), else every entry; kind and risk go into the bar', () => {
    expect(addressState(params('view=closed'))).toEqual({ view: 'closed', f: '', q: '' })
    expect(addressState(params('status=OPEN'))).toEqual({ view: 'open', f: '', q: '' })
    expect(addressState(params('status=OPEN&risk=YES'))).toEqual({ view: 'risk', f: '', q: '' })
    expect(addressState(params('status=OPEN&risk=ASSESSING&kind=RECALL'))).toEqual({ view: 'assessing', f: 'kind:RECALL', q: '' })
    expect(addressState(params('status=CLOSED&risk=NO'))).toEqual({ view: 'closed', f: 'risk:NO', q: '' })
    expect(addressState(params('kind=WRONG&view=nonsense'))).toEqual({ view: 'all', f: '', q: '' })
    expect(addressText(addressState(params('view=risk&risk=NO&kind=RECALL&q=sleeve')))).toBe('?view=risk&f=kind%3ARECALL&q=sleeve')
  })

  it('Open and Closed are the bar’s Status; a view that chooses the risk gives way to a Risk picked in the bar', () => {
    expect(REGISTER_BAR.term({ view: 'open', f: 'kind:RECALL', q: '' })).toBe('kind:RECALL;status:OPEN')
    expect(REGISTER_BAR.change({ view: 'all', f: '', q: '' }, 'status:CLOSED')).toMatchObject({ view: 'closed', f: '' })
    expect(REGISTER_BAR.change({ view: 'notices', f: '', q: '' }, 'risk:NO')).toMatchObject({ view: 'all', f: 'risk:NO' })
    expect(REGISTER_BAR.change({ view: 'uninformed', f: '', q: '' }, 'risk:NO')).not.toMatchObject({ view: 'all' })
  })

  it('the list and its tiles are asked with the view, the bar and the search', async () => {
    const asked: unknown[] = []
    const api = { get: async (path: string, options: { query: object }) => (asked.push([path, options.query]), { entries: [], counts: null }) } as unknown as ApiClient
    const address = { view: 'notices', f: 'kind:RECALL', q: ' sleeve ' } as const
    await listEntries(api, viewQuery(address, 100))
    await listEntries(api, viewQuery({ view: 'open', f: '', q: '' }, 50))
    await countEntries(api, countsQuery(address))
    expect(asked).toEqual([
      ['/compliance/register', { view: 'notices', f: 'kind:RECALL', q: 'sleeve', limit: 100 }],
      ['/compliance/register', { f: 'status:OPEN', limit: 50 }],
      ['/compliance/register/counts', { f: 'kind:RECALL', q: 'sleeve' }],
    ])
  })
})

describe('words of a row and the CSV', () => {
  it('names the first batches or serials and how many more', () => {
    expect(concernSummary(row(5))).toEqual({ kind: 'batch', shown: ['B-DEMO-0120', 'B-DEMO-0121'], more: 1 })
    expect(concernSummary(row(6))).toMatchObject({ kind: 'serial', more: 3 })
    expect(concernSummary(row(2))).toEqual({ kind: 'none', shown: [], more: 0 })
  })

  it('exports the view in the person’s language, one line per entry, quoting what holds a separator', () => {
    const csv = registerCsv([row(7), row(4)], en)
    const lines = csv.split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain('Reference,Reported on,Kind')
    expect(lines[1]).toContain('REG-DEMO-2026-0007')
    expect(lines[1]).toContain('Non-conformity')
    expect(lines[1]).toContain('A release taken back')
    expect(lines[2]).toContain('Closed')
    const it = createScopedTranslator('it', messagesFor('it', ['register', 'quality']), 'register')
    expect(registerCsv([row(4)], it).split('\r\n')[0]).toContain('Riferimento')
    expect(registerCsv([{ ...row(4), style: { ...row(4).style, name: 'Demo, "quoted"' } }], en)).toContain('"Demo, ""quoted"""')
  })
})

describe('the next duty and why an action is held', () => {
  const detail = (over: Partial<Entry>, shippedGoods = true): EntryDetail => detailOf({ ...row(8), ...over }, shippedGoods ? TRACE : TRACE_NOTHING_LEFT)

  it('walks the law’s order: assess → corrective action → distributors → authority → close', () => {
    expect(nextAction(detail({ risk: 'ASSESSING' }))).toBe('risk')
    expect(nextAction(detail({ risk: 'NO' }))).toBe('action')
    expect(nextAction(detail({ risk: 'NO', actionTaken: 'Done', actionCompletedAt: null }))).toBe('action')
    expect(nextAction(detail({ risk: 'NO', actionTaken: 'Done', actionCompletedAt: '2026-10-28T10:00:00.000Z' }))).toBe('distributors')
    expect(nextAction(detail({ risk: 'NO', actionTaken: 'Done', actionCompletedAt: '2026-10-28T10:00:00.000Z' }, false))).toBe('close')
    expect(nextAction(detail({ risk: 'YES', actionTaken: 'Done', actionCompletedAt: '2026-10-28T10:00:00.000Z', distributorsInformedAt: '2026-10-28T11:00:00.000Z' }))).toBe('authority')
    expect(nextAction(detail({ status: 'CLOSED' }))).toBeNull()
  })

  it('holds with the right first, then a closed entry, then the action’s own state', () => {
    const open = detail({})
    expect(actionHeld('risk', open, VIEW_ONLY)).toBe('held.manage')
    expect(actionHeld('risk', open, MANAGE)).toBeNull()
    expect(actionHeld('edit', detail({ status: 'CLOSED' }), MANAGE)).toBe('held.closed')
    expect(actionHeld('action', detail({ actionCompletedAt: '2026-10-28T10:00:00.000Z' }), MANAGE)).toBe('held.actionDone')
    expect(actionHeld('distributors', detail({ distributorsInformedAt: '2026-10-28T10:00:00.000Z' }), MANAGE)).toBe('held.informed')
    expect(actionHeld('authority', detail({ authorityNotifiedAt: '2026-10-28T10:00:00.000Z' }), MANAGE)).toBe('held.notified')
  })
})

describe('where the source and the evidence open', () => {
  it('links a reversal to its release found in the reversed releases, a lab result to its lot, else nothing', () => {
    expect(sourceLink(row(7), RELEASES)).toEqual({ kind: 'release', releaseId: RELEASES[0]!.id, label: 'REL-DEMO-2026-0031' })
    expect(sourceLink({ source: { type: 'QualityReleaseReversal', id: REVERSAL_ID }, lotIds: [] }, null)).toEqual({ kind: 'none' })
    expect(sourceLink({ source: { type: 'QualityReleaseReversal', id: 'another' }, lotIds: [] }, RELEASES)).toEqual({ kind: 'none' })
    expect(sourceLink({ source: { type: 'QualityReleaseReversal', id: REVERSAL_ID }, lotIds: [] }, [{ ...RELEASES[0]!, releaseNumber: null }])).toMatchObject({ label: 'WO-DEMO-0139' })
    expect(sourceLink(row(5), null)).toEqual({ kind: 'lot', lotId: DEMO_LOT_ID })
    expect(sourceLink(row(8), RELEASES)).toEqual({ kind: 'none' })
  })

  it('traces the first batch, else the first serial, else nothing', () => {
    expect(evidenceSubject(row(5))).toEqual({ batch: 'B-DEMO-0120' })
    expect(evidenceSubject(row(6))).toEqual({ serial: 'DEMO-S-000101' })
    expect(evidenceSubject(row(2))).toBeNull()
  })

  it('a picked day becomes now when it is today, else 10:00 UTC of that day', () => {
    const now = new Date('2026-10-29T08:00:00.000Z')
    expect(dayInstant('2026-10-29', '2026-10-29', now)).toBe(now.toISOString())
    expect(dayInstant('2026-10-27', '2026-10-29', now)).toBe('2026-10-27T10:00:00.000Z')
    expect(dayInstant('', '2026-10-29', now)).toBeUndefined()
  })
})

describe('New entry', () => {
  it('lists every problem at once; a recall names what it calls back', () => {
    expect(draftProblems(blankDraft(''))).toEqual(['new.problem.company', 'new.problem.style', 'new.problem.description'])
    expect(draftProblems({ ...blankDraft('c'), kind: 'RECALL', styleId: 's', description: 'x' })).toEqual(['new.problem.recallNeedsGarments'])
    expect(draftProblems({ ...blankDraft('c'), styleId: 's', description: 'x', batchNumbers: ['B-1'] })).toEqual([])
  })

  it('asks where the garments are only with a style and a batch or a serial; codes split on commas and spaces', () => {
    expect(canTrace({ ...blankDraft('c'), styleId: 's' })).toBe(false)
    expect(canTrace({ ...blankDraft('c'), styleId: 's', serials: ['S-1'] })).toBe(true)
    expect(splitCodes(' B-1, B-2\nB-1 ;B-3 ')).toEqual(['B-1', 'B-2', 'B-3'])
  })
})

describe('every design case draws in both languages with no key left on screen', () => {
  const KEY = /\b(?:list|tile|view|new|held|row|keys|csv|done|trace|record|tab|action|affected|event|assess|corrective|duties|duty|toClose|distributors|authority|dialog|kind|kindHint|risk|riskHint|status|source|keeper|noAccess|common|live|problem|check|stepUp)\.[A-Za-z_]+(?:\.[A-Za-z_]+)*/
  const render = (screen: DesignScreen<unknown>, model: unknown, locale: (typeof LOCALES)[number]) => {
    const View = screen.view as ComponentType<{ model: unknown }>
    return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model })))
  }
  for (const screen of [listScreen, entryScreen] as DesignScreen<unknown>[]) {
    for (const locale of LOCALES) {
      it(`${screen.screen} in ${locale}: ${screen.cases.length} cases`, () => {
        for (const item of screen.cases) {
          const html = render(screen, item.model, locale)
          expect(html.length, item.id).toBeGreaterThan(200)
          const text = html.replace(/<[^>]+>/g, ' ')
          expect(text.match(KEY)?.[0] ?? null, `${screen.screen}/${item.id} (${locale})`).toBeNull()
        }
      })
    }
  }

  it('the roles: read-only and production see every action held, sales reads which right it lacks, in words', () => {
    const html = (screen: DesignScreen<unknown>, id: string) => render(screen, screen.cases.find((item) => item.id === id)!.model, 'en')
    expect(html(listScreen as DesignScreen<unknown>, 'sales')).toContain('the right to see the PPE register')
    expect(html(listScreen as DesignScreen<unknown>, 'production')).toContain('the right to keep the PPE register')
    expect(html(entryScreen as DesignScreen<unknown>, 'production')).toContain('the right to keep the PPE register')
    expect(html(listScreen as DesignScreen<unknown>, 'read-only')).toContain('the right to keep the PPE register')
    expect(html(entryScreen as DesignScreen<unknown>, 'read-only')).toContain('the right to keep the PPE register')
    expect(html(entryScreen as DesignScreen<unknown>, 'from-reversal')).toContain('REL-DEMO-2026-0031')
    expect(html(entryScreen as DesignScreen<unknown>, 'from-reversal-no-link')).not.toContain('REL-DEMO-2026-0031')
    expect(html(entryScreen as DesignScreen<unknown>, 'from-lab')).toContain('/compliance/tests/')
  })

  it('no money on the register: no amount on any case', () => {
    for (const screen of [listScreen, entryScreen] as DesignScreen<unknown>[]) {
      for (const item of screen.cases) expect(render(screen, item.model, 'en'), `${screen.screen}/${item.id}`).not.toMatch(/€|EUR\b/)
    }
  })
})

// ---- B-TH-267: the register entry on RecordFrame (O-CMP-REG; the rule of picture 38, the tabs of 08-tabs) ----
describe('B-TH-267: the register entry on RecordFrame — Event · Affected units · Authority notices · Actions, the thread docked', () => {
  const screen = entryScreen as unknown as DesignScreen<unknown>
  const html = (id: string, locale: (typeof LOCALES)[number] = 'en') => {
    const found = screen.cases.find((item) => item.id === id)
    if (!found) throw new Error(`no case ${id}`)
    const View = screen.view as ComponentType<{ model: unknown }>
    return renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(View, { model: found.model })))
  }
  const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('four tabs; every old ?tab= keeps working (R-8): Activity → Event with the thread opened', () => {
    expect(RECORD_TABS).toEqual(['event', 'affected', 'authority', 'actions'])
    expect(MERGED_TABS).toEqual({ activity: 'event' })
    expect(tabOf('activity')).toBe('event')
    expect(tabOf('authority')).toBe('authority')
    expect(tabOf('actions')).toBe('actions')
    expect(tabOf('constructor')).toBe('event')
    expect(tabOf(null)).toBe('event')
  })

  it('ONE thread docked beside every tab, its "⋯" (R-ACT) on each; no Activity tab, no record panels, no dock copy', () => {
    for (const id of ['event', 'affected', 'actions', 'closed', 'thread-docked', 'w2b-authority']) {
      const page = html(id)
      expect(page.match(/class="fw-rcf-dock"/g)?.length, id).toBe(1)
      expect(page, id).toContain('aria-label="Thread tools"')
      expect(page, id).not.toContain('fw-rp-tabs')
      expect(page, id).not.toContain('tab=activity')
    }
    // Loading, not found, not for this role: inside the frame, the band stays, no thread.
    for (const id of ['loading', 'not-found', 'sales', 'error']) {
      const page = html(id)
      expect(page, id).not.toContain('class="fw-rcf-dock"')
      expect(textOf(page), id).toContain('PPE register')
    }
    const container = source('./record/EntryRecord.tsx')
    expect(container).toMatch(/<OfficeRecordThread\s+docked/)
    expect(container).toContain('const thread = threads ?')
    expect(container).toContain('party={party} partyRole="customer"')
    expect(container).not.toContain('?tab=activity')
    expect(container).not.toContain('fw.register.dock')
    const view = source('./record/view/EntryRecordView.tsx')
    expect(view).not.toContain('tab=activity')
    expect(view).not.toContain('RecordPanelsView')
  })

  it('a closed entry: read only, its correction a note in the thread docked beside it (no link to a tab that went)', () => {
    const page = html('closed')
    expect(textOf(page)).toContain('a correction is a note in its thread')
    expect(page).not.toContain('Add a note</a>')
  })

  it('the wall (W16, W34): the docked thread speaks of the reporting customer only', () => {
    const page = html('thread-docked')
    const dock = textOf(page.slice(page.indexOf('class="fw-rcf-dock"')))
    expect(dock).toContain('Moto Demo S.r.l.')
    expect(dock).not.toContain('Esempio Distribuzione')
    expect(dock).not.toMatch(/Brand Alpha|Brand Beta/)
  })
})
