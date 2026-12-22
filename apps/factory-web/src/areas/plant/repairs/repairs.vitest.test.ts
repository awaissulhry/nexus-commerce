import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { REPAIR_ACTS, REPAIR_STATES } from '@nexus/factory-domain/plant/repairs/rules'
import { ApiError } from '../../../lib/api/errors'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { LOCALES } from '../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { tabsFor } from '../_tabs/MachineTabs'
import { designScreen as checksDesign } from '../checks/fixtures'
import { halves, ready, type CheckDialog } from '../checks/model'
import { designScreen as papersDesign } from '../papers/fixtures'
import { linesOf, papersFor } from '../papers/model'
import { ASKED, type Repair } from './api'
import { designScreen } from './fixtures'
import { asksQueue, asksWhich, isDone, mayOrder, menuActs, minutesFrom, NS, problemOf, whenOf } from './model'

/** Machines & safety: which old addresses still open the queue, what a row offers, what the papers say, and every view in both languages. */

const refusal = (path: string) => new ApiError('conflict', 409, 'conflict', 'server words', null, [{ path, message: 'server words' }])

describe('the tabs', () => {
  it('are only the tabs of the person’s own work', () => {
    expect(tabsFor(['plant.view', 'safety.view', 'safety.incidents.view'])).toEqual(['repairs', 'checks', 'machines', 'accidents', 'papers'])
    expect(tabsFor(['plant.view'])).toEqual(['repairs', 'checks', 'machines'])
    // The company doctor finds the day's visits behind the one tab they have.
    expect(tabsFor(['safety.health.view'])).toEqual(['papers'])
    expect(tabsFor(['orders.view'])).toEqual([])
  })

  it('an old address with a question of the queue still opens the queue', () => {
    for (const text of ['?view=all', '?open=r1', '?tile=UNSAFE', '?report=1', '?f=x', '?machine=m1', '?site=s1']) expect(asksQueue(new URLSearchParams(text)), text).toBe(true)
    expect(asksQueue(new URLSearchParams(''))).toBe(false)
  })
})

describe('a row', () => {
  const row = (acts: Repair['acts']) => ({ acts })

  it('has its first press on it and the others behind the dots', () => {
    expect(menuActs(row(['WORKS', 'WAIT', 'NOT_GOING']))).toEqual(['WAIT', 'NOT_GOING'])
    expect(menuActs(row([]))).toEqual([])
    expect(isDone({ state: 'STOPPED' })).toBe(true)
    expect(isDone({ state: 'WAITS' })).toBe(false)
  })

  it('offers the part only to who repairs it and may ask the buyers', () => {
    expect(mayOrder(row(['GO', 'WORKS', 'WAIT']), true)).toBe(true)
    expect(mayOrder(row(['PART_HERE']), true)).toBe(true)
    expect(mayOrder(row(['PART_HERE']), false)).toBe(false)
    expect(mayOrder(row([]), true)).toBe(false)
    expect(mayOrder(row(['OPEN_AGAIN']), true)).toBe(false)
  })

  it('says the hour of today and the day of before', () => {
    expect(whenOf('2026-12-22T08:12:00Z', '2026-12-22T09:30:00Z', 'en')).toBe('09:12')
    expect(whenOf('2026-12-21T08:12:00Z', '2026-12-22T09:30:00Z', 'en')).toMatch(/21/)
    expect(minutesFrom('2026-12-22T09:05:30Z', '2026-12-22T09:30:00Z')).toBe(24)
    expect(minutesFrom(null, '2026-12-22T09:30:00Z')).toBeNull()
  })
})

it('a press that did not work says why in the person’s words', () => {
  expect(problemOf(new Error('no net'))).toBe('problem.offline')
  expect(problemOf(refusal('refusal/REPAIR_OTHER_LOCK'))).toBe('problem.otherLock')
  expect(problemOf(refusal('refusal/REPAIR_NOT_NOW'))).toBe('problem.notNow')
  expect(problemOf(refusal('refusal/SOMETHING_NEW'))).toBe('problem.failed')
  expect(asksWhich(refusal('refusal/REPAIR_WHICH_MACHINE'))).toBe(true)
  expect(asksWhich(refusal('refusal/REPAIR_NOT_NOW'))).toBe(false)
})

describe('a check', () => {
  const plans = checksDesign.cases[0]!.model.plans!
  const dialog = (over: Partial<CheckDialog> = {}): CheckDialog => ({ plan: plans[0]!, performedOn: '2026-12-22', outcome: 'PASSED', performedBy: 'Milo Maintenance', remarks: '', paper: null, ...over })

  it('that is late or comes soon stands before the later ones', () => {
    const parts = halves([...plans].reverse())
    expect(parts.now.map((plan) => plan.id)).toEqual(['1', '2'])
    expect(parts.later.map((plan) => plan.id)).toEqual(['3'])
  })

  it('is written down with its day, its checker and, unless it was good, what was found', () => {
    expect(ready(dialog(), '2026-12-22', true)).toBe(true)
    expect(ready(dialog({ performedOn: '2026-12-23' }), '2026-12-22', true)).toBe(false)
    expect(ready(dialog({ performedBy: ' ' }), '2026-12-22', true)).toBe(false)
    expect(ready(dialog({ outcome: 'PASSED_WITH_REMARKS' }), '2026-12-22', true)).toBe(false)
    expect(ready(dialog({ outcome: 'FAILED', remarks: 'The guard is loose' }), '2026-12-22', true)).toBe(true)
    // Not good locks the machine and makes its repair: only who may do both.
    expect(ready(dialog({ outcome: 'FAILED', remarks: 'The guard is loose' }), '2026-12-22', false)).toBe(false)
  })
})

describe('the safety papers', () => {
  it('are read only by who may read them: the visits of the doctor by their own right', () => {
    expect(papersFor(['safety.view'])).toEqual(['risk', 'ppe', 'training', 'chemicals', 'dates'])
    expect(papersFor(['safety.health.view'])).toEqual(['health'])
    expect(papersFor(['plant.view'])).toEqual([])
  })

  it('what is missing stands first, and a line that did not answer never says that all is well', () => {
    const lines = papersDesign.cases[0]!.model.lines!
    expect(lines[0]).toMatchObject({ id: 'ppe', tone: 'missing', act: 'ppe.act', said: [{ key: 'ppe.missing', count: 2 }, { key: 'ppe.unsigned', count: 1 }] })
    expect(linesOf(['risk'], { risk: 'unread' })[0]).toMatchObject({ tone: 'unread', said: [{ key: 'unread' }] })
    expect(linesOf(['risk'], {})[0]!.tone).toBe('unread')
    expect(linesOf(['risk'], { risk: { measuresOverdue: 0, measuresDueSoon: 0, reviewsDue: 0, rolesWithoutKitOrTraining: 0, signaturesMissing: 0, assessments: 0, withoutVersion: 0, today: '2026-12-22' } })[0]).toMatchObject({ tone: 'missing', said: [{ key: 'risk.none' }] })
    expect(linesOf(['chemicals'], { chemicals: { active: 0, withoutSds: 0, toRequest: 0, cabinets: 0 } })[0]).toMatchObject({ tone: 'ok', said: [{ key: 'chemicals.none' }] })
  })
})

describe('the words', () => {
  it('every state, press and answer of the buyers has its words in both languages', () => {
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, [NS])[NS]!)
      const keys = [...REPAIR_STATES.map((state) => `state.${state}`), ...REPAIR_ACTS.map((act) => `act.${act}`), ...ASKED.map((status) => `row.asked.${status}`)]
      for (const key of keys) expect(t(key, { who: 'x' }), `${locale} ${key}`).not.toBe(key)
    }
  })

  for (const locale of LOCALES) {
    it(`draws every case of the three pages in ${locale} with no key and no placeholder left`, () => {
      const groups = [...new Set(Object.keys(messagesFor(locale, [NS])[NS]!).filter((key) => key.includes('.')).map((key) => key.split('.')[0]))]
      const left = new RegExp(`(?<![\\w.@/])(?:${groups.join('|')})\\.[a-zA-Z_]+`)
      for (const screen of [designScreen, checksDesign, papersDesign] as unknown as DesignScreen<unknown>[]) {
        for (const item of screen.cases) {
          const html = renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'plant', 'ds-words', NS]) }, createElement(screen.view as never, { model: item.model })))
          const text = html.replace(/<[^>]*>/g, ' ')
          expect(left.exec(text)?.[0] ?? null, `${screen.screen} ${item.id}`).toBeNull()
          expect(/\{[a-zA-Z]+\}/.exec(text)?.[0] ?? null, `${screen.screen} ${item.id}`).toBeNull()
        }
      }
    })
  }
})
