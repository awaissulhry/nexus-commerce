import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { COMPLAINT_CASE_STATES, MILESTONE_STEPS, OUTCOMES_WANTED, RECORDED_OUTCOMES_WANTED, RETURN_CASE_STATES } from '@nexus/factory-domain/sales/portal-returns/rules'
import { RETURN_DISPOSITIONS, RETURN_GRADES } from '@nexus/factory-domain/sales/returns/rules'
import { ApiError } from '../../../lib/api/errors'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { complaintRecord, returnableRead, returnRecord } from './design-data'
import { designScreen as listScreen } from './fixtures'
import {
  cancelHeld,
  caseHref,
  caseTypeOf,
  complaintStateOfStatus,
  complaintSteps,
  eightDProgress,
  listQuery,
  NS,
  offersCancel,
  photoProblem,
  photosHeld,
  photosLeft,
  refusalKey,
  returnSteps,
  sendPhotosHeld,
  sheetCsv,
  sheetTabOf,
  startHeld,
  startOf,
  stateTone,
  stateWords,
  tabOf,
  threadTypeOf,
  viaKey,
  type PickedPhoto,
} from './model'
// ---- B-TH-275
import { caseThreadHref, RECORD_TABS } from './model'
import { returnBandOf, complaintBandOf } from './band'
import type { ReturnRecord } from './api'
import { goodsAwayOf } from './model'
import { returnWords } from './design-data'
import { repairBandOf } from './repair/band'
import { REPAIR_THREAD_TYPE, repairTabOf } from './repair/model'
import { designScreen as repairScreen } from './repair/fixtures'
import { portalArrivalOf } from '../../shell/record/model'
// ---- end B-TH-275
import { designScreen as recordScreen } from './record/fixtures'
// ---- follow-up (th9-web-b)
import { returnableSchema } from './api'
import { itemFacts, orderFact } from './model'
// ---- end follow-up
// ---- s4 (N28): the sheet
import { PORTAL_NO_PRICE_READ, PORTAL_READ } from '../../../lib/returns-grid/fixtures'
import { caseNameOf } from '../../../lib/returns-grid/view/ReturnsGridCells'
import { returnsWordsFor } from '../../../lib/returns-grid/words'
import { hiddenColumnsOf } from './hooks'
import { listBand } from './list-cases'
import { caseItemsOf, caseMarkOf } from './view/CaseParts'
// ---- end s4

/**
 * SCR-187 (B-W2b-197): the customer's Returns & claims, pure — the addresses and tabs, the steps of a return and of a
 * complaint, why Cancel, Add photos and New wait (OUR words by code), the photos a person picks, a refusal in our words, the
 * CSV of the sheet's cases — the words of every code in both languages, and every design case drawn in Italian and English with no
 * raw key (and no money without the price right).
 */

const t = createTranslator('en', CATALOGUE.en[NS] ?? {})
const at = (iso: string) => iso
const WHO = { preview: false, mayRequest: true, offline: false }
const has = (locale: 'it' | 'en', key: string) => {
  const flat = (tree: unknown, prefix = ''): string[] =>
    typeof tree === 'object' && tree !== null ? Object.entries(tree).flatMap(([name, value]) => (typeof value === 'string' ? [prefix + name] : flat(value, `${prefix}${name}.`))) : []
  const keys = new Set(flat(CATALOGUE[locale][NS]))
  return keys.has(key) || (keys.has(`${key}_one`) && keys.has(`${key}_other`))
}

// pp-fx1 (pp-w1 w1.1): under 1280 px "Messages (2 new)" rides in the band — the live frame sets it there (usePortalBandThread), the
// design case's band carries it (withThreadButton) — ONE button, before the page's main; the body draws no row of its own.
const inBand = (html: string, label: string) => {
  expect(html, label).toContain('class="fw-pband-thread')
  expect(html.indexOf('fw-pband-thread'), label).toBeLessThan(html.indexOf('id="main-content"'))
  // owb-po5.1 (brief: today's thread button "Messages (2 new)" turns into Chat in the shared band, on purpose): "Chat · 2 new".
  expect(html.match(/Chat · 2 new/g)?.length, label).toBe(1)
  expect(html, label).toContain('aria-label="Chat, 2 new messages"')
}

describe('the web keeps the API’s codes', () => {
  it('outcomes and steps are the domain’s', () => {
    expect([...OUTCOMES_WANTED]).toEqual(['REPLACE', 'REPAIR', 'CREDIT'])
    expect([...MILESTONE_STEPS]).toEqual(['ASKED', 'DECIDED', 'BACK_WITH_US', 'INSPECTED', 'OUTCOME'])
  })
})

describe('addresses and tabs', () => {
  it('writes the sheet’s tab and search in the address (Open, the default, is left out); an old ?chip= opens its tab', () => {
    expect(listQuery('OPEN', ' ')).toBe('')
    expect(listQuery('WAITING', ' R-2026 ')).toBe('?tab=WAITING&q=R-2026')
    // N33: the filter bar's term stays in the address beside the tab and the search.
    expect(listQuery('ALL', '', 'kind:RETURN;opened:this-week')).toBe('?tab=ALL&f=kind%3ARETURN%3Bopened%3Athis-week')
    for (const chip of ['OPEN', 'WAITING', 'CLOSED', 'ALL'] as const) expect(sheetTabOf(null, chip)).toBe(chip)
    expect(sheetTabOf('NOT_EQUAL', 'CLOSED')).toBe('NOT_EQUAL')
    expect(sheetTabOf('nonsense', null)).toBe('OPEN')
    // The office's own tabs are none of the portal's.
    expect(sheetTabOf('ASKED')).toBe('OPEN')
  })

  it('?start= opens once: REPAIR the repair’s window, anything else New return or claim; then the address is clean', () => {
    expect(startOf('REPAIR')).toBe('repair')
    for (const value of ['RETURN', 'COMPLAINT', 'REMAKE']) expect(startOf(value)).toBe('new')
    expect(startOf(null)).toBeNull()
    expect(startOf('')).toBeNull()
    const page = readFileSync(new URL('./ReturnsPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("if (start === 'repair') openers.current.openRepair(order)")
    expect(page).toContain('else openers.current.openNew(order)')
    // The address keeps its tab, search and filter bar (N33), only the ?start= goes.
    expect(page).toContain('now.go(now.tab, now.q, now.f)')
  })

  it('a return and a complaint open their own page on Status; Messages lands on the docked thread (B-TH-275)', () => {
    expect(caseHref('/p/X', 'RETURN', 'r1')).toBe('/p/X/returns/r1?tab=status')
    expect(caseHref('/p/X', 'COMPLAINT', 'c1', 'request')).toBe('/p/X/returns/complaints/c1?tab=request')
    expect(caseThreadHref('/p/X', 'RETURN', 'r1')).toBe('/p/X/returns/r1?tab=messages')
    expect(tabOf('nonsense')).toBe('status')
    expect(tabOf('request')).toBe('request')
    expect(threadTypeOf('RETURN')).toBe('ReturnAuthorisation')
    expect(threadTypeOf('COMPLAINT')).toBe('Complaint')
  })
})

describe('words by code, never the API’s sentence', () => {
  it('a state this page knows takes OUR words; an unknown one falls back to the API’s pair', () => {
    expect(stateWords(t, 'en', 'RETURN', 'SEND_IT_BACK', { it: 'x', en: 'x' })).toBe('Approved — send it back')
    expect(stateWords(t, 'en', 'RETURN', 'SOMETHING_NEW', { it: 'nuovo', en: 'new' })).toBe('new')
    expect(stateTone('RETURN', 'SEND_IT_BACK')).toBe('warning')
    expect(stateTone('RETURN', 'NOT_ACCEPTED')).toBe('danger')
    expect(stateTone('COMPLAINT', 'ANSWERED')).toBe('success')
    expect(complaintStateOfStatus('TRIAGED')).toBe('INVESTIGATING')
    expect(viaKey('LINK')).toBe('via.LINK')
    expect(viaKey('FAX')).toBe('via.OTHER')
  })
})

describe('where it is', () => {
  it('a return’s five steps for the DS tracker, each done with its day', () => {
    const steps = returnSteps(returnRecord('AUTHORISED').progress.milestones, t, at)
    expect(steps.map((step) => [step.id, step.state])).toEqual([
      ['ASKED', 'done'],
      ['DECIDED', 'done'],
      ['BACK_WITH_US', 'current'],
      ['INSPECTED', 'todo'],
      ['OUTCOME', 'todo'],
    ])
    expect(steps[0]!.label).toBe('Asked')
    // The goods are still at the customer's, or on their way, whatever we ask meanwhile: never "back with us" before they are.
    const third = (record: ReturnRecord) => returnSteps(record.progress.milestones, t, at, goodsAwayOf(record))[2]!.label
    const approved = returnRecord('AUTHORISED')
    expect(third({ ...approved, progress: { ...approved.progress, instructions: true } })).toBe('Send it back')
    const asked = { forYou: true, code: 'ANSWER_US', words: { en: 'x', it: 'x' } }
    expect(third({ ...approved, next: asked, progress: { ...approved.progress, instructions: true, saidSent: true } })).toBe('On its way to us')
    // Here already (also when the day of the arrival is not known), or no goods are expected.
    expect(third({ ...approved, status: 'RECEIVED' })).toBe('Back with us')
    expect(third({ ...approved, progress: { ...approved.progress, instructions: false } })).toBe('Back with us')
  })

  it('a complaint: received, being investigated, answered, closed (answered skipped when closed without a letter)', () => {
    expect(complaintSteps(complaintRecord('INVESTIGATING'), t, at).map((step) => step.state)).toEqual(['done', 'current', 'todo', 'todo'])
    expect(complaintSteps(complaintRecord('ANSWERED'), t, at).map((step) => step.state)).toEqual(['done', 'done', 'done', 'current'])
    expect(complaintSteps({ ...complaintRecord('CLOSED'), progress: { answerBy: null, answeredAt: null } }, t, at).map((step) => step.state)).toEqual(['done', 'done', 'skipped', 'done'])
  })

  it('the 8D bar from the step reached (the domain’s own words); a plain CAPA has none', () => {
    expect(eightDProgress({ en: 'Why it happened', it: 'Perché è successo' })).toEqual({ done: 3, of: 8 })
    expect(eightDProgress({ en: 'All steps done', it: 'Tutti i passi fatti' })).toEqual({ done: 8, of: 8 })
    expect(eightDProgress({ en: 'Plan', it: 'Pianificazione' })).toBeNull()
    expect(eightDProgress(null)).toBeNull()
  })
})

describe('why an act waits', () => {
  it('Cancel: a preview, may not ask, the goods are back, closed, offline — in that order', () => {
    const approved = returnRecord('AUTHORISED')
    expect(cancelHeld(approved, WHO)).toBeNull()
    expect(cancelHeld(approved, { ...WHO, preview: true })).toBe('held.preview')
    expect(cancelHeld(approved, { ...WHO, mayRequest: false })).toBe('held.mayRequest')
    expect(cancelHeld(returnRecord('RECEIVED'), WHO)).toBe('held.goodsBack')
    expect(cancelHeld(returnRecord('CLOSED'), WHO)).toBe('held.closed')
    expect(cancelHeld(approved, { ...WHO, offline: true })).toBe('held.offline')
    expect(offersCancel(returnRecord('INSPECTED'))).toBe(true)
    expect(offersCancel(returnRecord('CANCELLED'))).toBe(false)
  })

  it('Add photos: until we decide (a return) or answer (a complaint); the upload right; offline', () => {
    const who = { ...WHO, mayUpload: true }
    expect(photosHeld('RETURN', returnRecord('RECEIVED'), who)).toBeNull()
    expect(photosHeld('RETURN', returnRecord('INSPECTED'), who)).toBe('held.decided')
    expect(photosHeld('COMPLAINT', complaintRecord('ANSWERED'), who)).toBe('held.answered')
    expect(photosHeld('RETURN', returnRecord('REQUESTED'), { ...who, mayUpload: false })).toBe('held.mayUpload')
    expect(photosHeld('RETURN', returnRecord('REQUESTED'), { ...who, offline: true })).toBe('held.offline')
  })

  it('New return or claim, and a repair: a preview, may not ask, offline', () => {
    expect(startHeld(WHO)).toBeNull()
    expect(startHeld({ ...WHO, preview: true })).toBe('held.preview')
    expect(startHeld({ ...WHO, mayRequest: false })).toBe('held.mayRequest')
    expect(startHeld({ ...WHO, offline: true })).toBe('held.offline')
  })
})

describe('photos', () => {
  it('a photo the API takes: JPEG, PNG, WebP or HEIC up to 15 MB', () => {
    expect(photoProblem({ type: 'image/jpeg', size: 2_000_000 })).toBeNull()
    expect(photoProblem({ type: 'image/jpg', size: 2_000_000 })).toBeNull()
    expect(photoProblem({ type: 'application/pdf', size: 2_000 })).toBe('photos.problem.type')
    expect(photoProblem({ type: 'image/png', size: 16 * 1_048_576 })).toBe('photos.problem.size')
  })

  it('10 per record; Send waits with nothing to send or while sending', () => {
    const photo = (state: PickedPhoto['state'], problem: string | null = null): PickedPhoto => ({ id: Math.random().toString(), name: 'a.jpg', type: 'image/jpeg', size: 1, state, problem })
    expect(photosLeft(8, [photo('waiting'), photo('waiting', 'photos.problem.type')])).toBe(1)
    expect(photosLeft(10, [])).toBe(0)
    expect(sendPhotosHeld([photo('waiting')], null, false)).toBeNull()
    expect(sendPhotosHeld([photo('sent')], null, false)).toBe('photos.held.none')
    expect(sendPhotosHeld([photo('waiting')], null, true)).toBe('held.busy')
    expect(sendPhotosHeld([photo('waiting')], 'held.preview', false)).toBe('held.preview')
  })
})

describe('the band', () => {
  const held = (locale: 'it' | 'en', key: string) => createTranslator(locale, CATALOGUE[locale][NS] ?? {})(key)

  it('New return or claim, and behind ⋯ a repair and a safety report', () => {
    for (const locale of ['it', 'en'] as const) {
      const band = listBand(locale, '2026-11-10T10:42:00Z')
      expect(band.actions?.map((action) => [action.label, action.heldReason ?? null]), locale).toEqual([[returnsWordsFor(locale, 'outside')('head.new'), null]])
      expect(band.more?.map((item) => [item.id, item.label, item.disabled ?? false])).toEqual([
        ['repair', CATALOGUE[locale]['returns-repair']!['portal.start.title'], false],
        ['safety', CATALOGUE[locale]['safety-reports']!['portal.open'], false],
      ])
      expect(band.keys?.map((key) => key.keys.join('+'))).toEqual(['c', '↵'])
    }
  })

  it('an office preview holds New return or claim and the repair, and says why in words', () => {
    for (const locale of ['it', 'en'] as const) {
      const why = held(locale, startHeld({ ...WHO, preview: true })!)
      const band = listBand(locale, null, why)
      expect(band.actions?.[0]?.heldReason, locale).toBe(why)
      expect(band.more?.[0]).toMatchObject({ id: 'repair', disabled: true, description: why })
      expect(why).not.toMatch(/held\./)
    }
  })
})

describe('the columns a person hid', () => {
  it('are read back as kept; an old or broken value hides nothing, a column that must stay is never hidden', () => {
    expect([...hiddenColumnsOf(JSON.stringify(['next', 'case', 'nonsense']))]).toEqual(['next'])
    for (const kept of [null, 'not json', '{}', '5']) expect([...hiddenColumnsOf(kept)]).toEqual([])
  })
})

describe('a refusal in our words', () => {
  it('maps the API’s kinds and issue paths to keys (never the API’s English)', () => {
    expect(refusalKey(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'body/lines/0/quantity' }]))).toBe('problem.changed')
    expect(refusalKey(new ApiError('conflict', 409, 'conflict', 'x'))).toBe('problem.changed')
    expect(refusalKey(new ApiError('forbidden', 403, 'forbidden', 'x'))).toBe('problem.forbidden')
    expect(refusalKey(new ApiError('invalid', 400, 'invalid', 'x', null, [{ path: 'body/contentType' }]))).toBe('photos.problem.type')
    expect(refusalKey(new Error('x'))).toBe('problem.internal')
  })
})

describe('the CSV of the sheet’s cases (s4 N28)', () => {
  const csvOf = (read: typeof PORTAL_READ) => {
    const sheet = returnsWordsFor('en', 'outside')
    return sheetCsv(read.cases, { seesPrices: read.seesPrices, locale: 'en', t, sheet, nameOf: (item) => caseNameOf(item, sheet), at }).split('\n')
  }

  it('one line per row of a case, in the person’s words, both amounts as plain figures', () => {
    const csv = csvOf(PORTAL_READ)
    expect(csv[0]!.split(';').slice(0, 11)).toEqual(['Case', 'Your reference', 'Item', 'Size', 'Pieces', 'Reason', 'You want', 'Status', 'Next step', 'Opened', 'Last update'])
    expect(csv[0]!.split(';')).toHaveLength(14)
    expect(csv).toHaveLength(1 + PORTAL_READ.cases.reduce((sum, item) => sum + Math.max(1, item.lines.length), 0))
    expect(csv.some((line) => /;\d+\.\d{2};/.test(line))).toBe(true)
    expect(csv.join('\n')).not.toMatch(/€/)
  })

  it('without the price right the file holds no amount, not even a column for one', () => {
    const csv = csvOf(PORTAL_NO_PRICE_READ)
    expect(csv[0]!.split(';')).toHaveLength(11)
    expect(csv.join('\n')).not.toMatch(/€|\d+[.,]\d{2}(?!\d)/)
    // Even an amount a read held by mistake stays out of it.
    const leaked = csvOf({ ...PORTAL_READ, seesPrices: false })
    expect(leaked[0]!.split(';')).toHaveLength(11)
    expect(leaked.join('\n')).not.toMatch(/;\d+\.\d{2}(;|$)/m)
  })
})

describe('words', () => {
  it('every code the pages word has its words in both languages', () => {
    for (const locale of ['it', 'en'] as const) {
      const keys = [
        ...RETURN_CASE_STATES.map((state) => `state.RETURN.${state}`),
        ...COMPLAINT_CASE_STATES.map((state) => `state.COMPLAINT.${state}`),
        ...MILESTONE_STEPS.map((step) => `step.${step}`),
        ...COMPLAINT_CASE_STATES.map((state) => `step.${state}`),
        // B-W2b-368: the recorded wish (REMAKE too) is shown on the request.
        ...RECORDED_OUTCOMES_WANTED.map((code) => `outcome.${code}`),
        ...RETURN_GRADES.map((grade) => `grade.${grade}`),
        ...RETURN_DISPOSITIONS.map((code) => `disposition.${code}`),
        ...['PORTAL', 'LINK', 'OFFICE', 'EMAIL', 'PHONE', 'OTHER'].map((via) => `via.${via}`),
        ...['preview', 'previewFiles', 'mayRequest', 'mayUpload', 'goodsBack', 'closed', 'decided', 'answered', 'offline', 'busy', 'reading', 'noDocuments', 'noPdf'].map((key) => `held.${key}`),
        ...['internal', 'forbidden', 'missing', 'changed', 'invalid', 'tooMany', 'unavailable', 'signedOut', 'documentForbidden', 'documentFailed'].map((key) => `problem.${key}`),
        ...['type', 'size', 'full', 'failed'].map((key) => `photos.problem.${key}`),
        'photos.held.none',
      ]
      expect(keys.filter((key) => !has(locale, key)), locale).toEqual([])
    }
  })

  it('both catalogues hold the same keys', () => {
    const flat = (tree: unknown, prefix = ''): string[] =>
      typeof tree === 'object' && tree !== null ? Object.entries(tree).flatMap(([name, value]) => (typeof value === 'string' ? [prefix + name] : flat(value, `${prefix}${name}.`))) : []
    expect(flat(CATALOGUE.it[NS]).sort()).toEqual(flat(CATALOGUE.en[NS]).sort())
  })
})

const KEY = /\b(?:list|row|held|band|keys|col|state|ref|tabs|record|via|step|next|notice|messages|unsaved|problem|complaints|request|status|grade|disposition|outcome|cancel|photos|viewer|start|offline|noAccess|item|nav)\.[a-zA-Z_]+(?:\.[a-zA-Z_]+)*\b/

describe('SCR-187 design cases', () => {
  for (const screen of [listScreen, recordScreen] as unknown as DesignScreen<unknown>[]) {
    it(`${screen.screen}: every case draws in Italian and English with no raw key; money only on the sheet, with the price right`, () => {
      for (const locale of ['it', 'en'] as const) {
        for (const entry of screen.cases) {
          const html = renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(screen.view, { model: entry.model })))
          expect(html, `${screen.screen}/${entry.id} (${locale})`).toContain('main-content')
          expect(html.match(KEY)?.[0] ?? null, `${screen.screen}/${entry.id} (${locale})`).toBeNull()
          if (screen.screen !== 'SCR-187' || entry.id === 'no-price') expect(html, `${screen.screen}/${entry.id} (${locale})`).not.toMatch(/€/)
          expect(html).not.toMatch(/@(?!example\b)[a-z0-9-]+\.(com|it|eu)\b/)
        }
      }
    })
  }
})

// ---- B-TH-275 (threads plan TH-6; P-CUS-RET, P-CUS-CMP, P-CUS-REP, P-CUS-RET-LIST; picture 22): the cases on the portal record
// frame — tabs 3 → 2, the conversation docked (no Messages tab, no Ask modal), the repair's OWN thread, the list's new-messages mark.
describe('B-TH-275 — returns, complaints and repairs dock their conversation', () => {
  const draw = (screen: DesignScreen<unknown>, id: string, locale: 'it' | 'en' = 'en') =>
    renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, Object.keys(CATALOGUE[locale])) }, createElement(screen.view, { model: screen.cases.find((item) => item.id === id)!.model })))

  it('tabs 3 → 2 (Request, Status); an old ?tab=messages lands on Status with the conversation shown and focused', () => {
    expect([...RECORD_TABS]).toEqual(['request', 'status'])
    expect((RECORD_TABS as readonly string[]).includes('messages')).toBe(false)
    expect(tabOf('messages')).toBe('status')
    expect(tabOf(null)).toBe('status')
    const href = caseThreadHref('/p/X', 'COMPLAINT', 'c1')
    expect(href).toBe('/p/X/returns/complaints/c1?tab=messages')
    expect(portalArrivalOf(href.slice(href.indexOf('?')))).toEqual({ openThread: true, focus: true })
  })

  it('the bands: two link tabs, "Ask a question" about the case itself', () => {
    const words = returnWords('en')
    const ret = returnRecord('AUTHORISED')
    const band = returnBandOf({ words, record: ret, tab: 'status', prefix: '/p/X', facts: { photosHeld: null, cancelHeld: null, labelHref: null, creditNotes: [] } })
    expect(band.tabs?.items.map((item) => item.id)).toEqual(['request', 'status'])
    expect(band.ask).toEqual({ type: 'ReturnAuthorisation', id: ret.id, label: ret.number })
    const complaint = complaintRecord('INVESTIGATING')
    const cband = complaintBandOf({ words, record: complaint, tab: 'request', prefix: '/p/X', photosHeld: null })
    expect(cband.tabs?.items.map((item) => item.id)).toEqual(['request', 'status'])
    expect(cband.ask?.type).toBe('Complaint')
    // "Add photos" waits while offline; who has no right to it does not see it in the band.
    const photosOf = (photosHeld: string | null) => complaintBandOf({ words, record: complaint, tab: 'status', prefix: '/p/X', photosHeld }).actions?.map((action) => action.id)
    expect([photosOf(null), photosOf('held.offline'), photosOf('held.mayUpload')]).toEqual([['photos'], ['photos'], []])
  })

  it('a repair has its OWN thread (RepairOrder, B-TH-081): docked, and "Ask a question" asks about the repair', () => {
    expect(REPAIR_THREAD_TYPE).toBe('RepairOrder')
    expect(repairTabOf('messages')).toBe('status')
    const html = draw(repairScreen as unknown as DesignScreen<unknown>, 'estimate')
    // owb-po4.2 (on purpose): the portal's rail is the office's AppRail, an <aside> too — count the dock.
    expect(html.match(/<aside[^>]*class="fw-prf-dock"/g)?.length).toBe(1)
    expect(html).toContain('id="messages"')
    expect(html).toContain('data-mode="docked"')
    const page = readFileSync(new URL('./repair/RepairPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('<PortalThread type={REPAIR_THREAD_TYPE} id={repair.id} />') // pt-w2 W2.3: no showRecord (the record pair went)
    const bandSource = readFileSync(new URL('./repair/band.ts', import.meta.url), 'utf8')
    expect(bandSource).toContain("ask: { type: 'RepairOrder', id: repair.id, label: repair.number }")
    expect(typeof repairBandOf).toBe('function')
  })

  it('a return and a complaint: ONE docked conversation beside the tab; narrower, "Messages (2 new)"', () => {
    const screen = recordScreen as unknown as DesignScreen<unknown>
    const docked = draw(screen, 'approved')
    expect(docked.match(/<aside[^>]*class="fw-prf-dock"/g)?.length).toBe(1) // owb-po4.2: the rail is an <aside> too
    expect(docked).toContain('id="messages"')
    expect(docked).not.toContain('tab=messages')
    const narrow = draw(screen, 'th-275-narrow')
    expect(narrow).toContain('data-mode="stacked"')
    inBand(narrow, 'return')
    inBand(draw(screen, 'complaint-narrow'), 'complaint')
    inBand(draw(repairScreen as unknown as DesignScreen<unknown>, 'th-275-narrow'), 'repair')
    for (const [screenOf, id] of [[screen, 'th-275-narrow-open'], [repairScreen as unknown as DesignScreen<unknown>, 'th-275-narrow-open']] as const) expect(draw(screenOf, id), id).not.toContain('fw-pband-thread')
    // The case pages draw no office SO- order number (plan §0.5): the replacement order and the complaint's order in words.
    for (const entry of screen.cases) expect(draw(screen, entry.id).match(/\bSO-\d{4}-\d+/)?.[0] ?? null, entry.id).toBeNull()
  })

  it('the sheet: the person’s own new messages beside a case, and its ⋯ › Messages, open the case with its conversation shown (s4 N28)', () => {
    const item = PORTAL_READ.cases[0]!
    const mark = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', Object.keys(CATALOGUE.en)) }, caseMarkOf(item, '/p/X', { [item.id]: { newCount: 2, lastAt: '2026-11-10T09:42:00Z' } })))
    expect(mark).toContain('2 new')
    expect(mark).toContain(`href="${caseThreadHref('/p/X', caseTypeOf(item), item.id)}"`)
    // Nothing at all on a case without a new message.
    expect(caseMarkOf(item, '/p/X', {})).toBeNull()
    expect(caseMarkOf(item, '/p/X', { [item.id]: { newCount: 0, lastAt: null } })).toBeNull()
    const items = caseItemsOf(item, '/p/X', t)
    expect(items.map((item) => item.label)).toEqual(['Status', 'Request', 'Messages'])
    expect(items[2]!.href).toBe(caseThreadHref('/p/X', caseTypeOf(item), item.id))
    // ONE read of the cases shown, by each case's own thread type, through the portal's own client; only with the thread right.
    const page = readFileSync(new URL('./ReturnsPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('cases.map((item) => ({ recordType: threadTypeOf(caseTypeOf(item)), id: item.id }))')
    expect(page).toContain('...(readsThreads ? { caseMark } : {})')
  })

  it('the words of the docked conversation exist in both languages; no Messages tab word is left', () => {
    for (const locale of ['it', 'en'] as const) {
      const words = CATALOGUE[locale][NS]!
      expect(words['messages.labelReturn'], locale).toBeTruthy()
      expect(words['messages.labelComplaint'], locale).toBeTruthy()
      expect(words['status.replacementOpen'], locale).toBeTruthy()
      expect(words['request.orderOpen'], locale).toBeTruthy()
      expect(words['tabs.messages']).toBeUndefined()
      expect(words['messages.hint']).toBeUndefined()
      expect(CATALOGUE[locale]['returns-repair']!['portal.record.messagesLabel'], locale).toBeTruthy()
    }
  })
})
// ---- end B-TH-275

// ---- follow-up (th9-web-b; plan §0.5 "counts do not leak"): an item names the customer's OWN order, never the office series.
describe('the order an item came on, in the customer’s own number', () => {
  const base = returnableRead().items[0]!
  const withOrder = (order: NonNullable<typeof base.order>) => ({ ...base, order })

  it('says “your order 12, line 1” from the customer’s own number, in both languages, and never an office number', () => {
    const own = withOrder({ id: 'o', yourNumber: { seq: 12, words: { en: 'Your order 12', it: 'Il vostro ordine 12' } }, yourRef: 'BA-PO-771', lineSeq: 1 })
    expect(orderFact(own.order, t)).toBe('your order 12, line 1')
    expect(orderFact(own.order, createTranslator('it', CATALOGUE.it[NS] ?? {}))).toBe('vostro ordine 12, riga 1')
    expect(itemFacts(own, t)[0]).toBe('your order 12, line 1')
    expect(itemFacts(own, t).join(' · ')).not.toMatch(/SO-/)
  })

  it('falls back to the PO they gave, then to “one of your orders”', () => {
    expect(orderFact({ id: 'o', yourNumber: null, yourRef: 'BA-PO-771', lineSeq: 2 }, t)).toBe('your PO BA-PO-771, line 2')
    expect(orderFact({ id: 'o', yourNumber: null, yourRef: null, lineSeq: 3 }, t)).toBe('one of your orders, line 3')
  })

  it('reads an answer with the customer’s number and refuses one that names only the office series', () => {
    const answer = { ...returnableRead(), items: [{ ...base, order: { id: 'o', yourNumber: { seq: 7, words: { en: 'Your order 7', it: 'Il vostro ordine 7' } }, yourRef: null, lineSeq: 1 } }] }
    expect(returnableSchema.parse(answer).items[0]!.order).toEqual({ id: 'o', yourNumber: { seq: 7, words: { en: 'Your order 7', it: 'Il vostro ordine 7' } }, yourRef: null, lineSeq: 1 })
    expect(returnableSchema.safeParse({ ...answer, items: [{ ...base, order: { id: 'o', number: 'SO-2026-0141', lineSeq: 1 } }] }).success).toBe(false)
  })

  it('has the three words in Italian and English', () => {
    for (const locale of ['it', 'en'] as const) for (const key of ['start.orderLine', 'start.orderRefLine', 'start.orderLineOnly']) expect(has(locale, key), `${locale} ${key}`).toBe(true)
  })
})
// ---- end follow-up
