import { readFileSync } from 'node:fs'
import { createElement, type ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../lib/i18n/messages'
import { render, renderView, textOf } from '../lib/record-thread/parts/testing'
import { seesPrices } from './home/design-desk/model'
import { DesignDeskView, type DesignDeskModel } from './home/design-desk/view/DesignDeskView'
import { saidByThePage } from './products/changes/model'
import { designScreen as changeScreen } from './products/changes/record/fixtures'
import type { ChangeRecordModel } from './products/changes/record/view-model'

/**
 * gh-b-45 (glitch hunt 2026-12-07, the last web rows):
 *   V09-P22#2 /purchasing/reports at 390: the reason pills wrapped into two rows inside one box.
 *   V10-P03#2 / V10-P04#2 a change order / request during an outage: "Offline …" said twice / three times (the page's banner, a
 *   "Read-only: Offline …" banner, the Photos hint).
 *   V02-P06#2 /home/design-desk: the designer's note ("… You see no price.") drawn for everyone, also for one who sees prices.
 * No DOM here (environment node): the states are drawn, the DS mode is pinned in the source.
 */

const EN = CATALOGUE.en
const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const count = (text: string, part: string): number => text.split(part).length - 1

describe('gh-b-45 — V09-P22#2: the late lines’ reason strip scrolls, never wraps', () => {
  it('LatePanel passes the DS SegmentedControl overflow="scroll" (the fade + arrow at a cut edge), no `wrap`', () => {
    const panel = source('./purchasing/reports/view/LatePanel.tsx')
    const strip = panel.slice(panel.indexOf('<SegmentedControl'), panel.indexOf('/>', panel.indexOf('<SegmentedControl')))
    expect(strip).toContain('overflow="scroll"')
    expect(strip).not.toMatch(/^\s+wrap$/m)
  })
})

describe('gh-b-45 — V10-P03#2 / V10-P04#2: a change record says offline ONCE (its banner)', () => {
  const NS = 'products-changes'
  const pageOffline = EN[NS]!['record.offline']!
  const heldOffline = EN[NS]!['held.offline']!
  const readOnly = EN[NS]!['record.readOnly']!.replace('{reason}', '')
  type Case = { record: ChangeRecordModel }
  const drawOffline = (id: string, over: Partial<ChangeRecordModel> = {}): string => {
    const model = changeScreen.cases.find((item) => item.id === id)!.model as unknown as Case
    return textOf(renderView(changeScreen.view as ComponentType<{ model: unknown }>, { ...model, record: { ...model.record, live: 'offline', ...over } }))
  }

  it('the helper: only a reason that is offline is said by the page', () => {
    expect(saidByThePage({ key: 'held.offline' })).toBe(true)
    expect(saidByThePage({ key: 'held.viewOnly' })).toBe(false)
    expect(saidByThePage(null)).toBe(false)
  })

  it('a change order (V10-P03#2): the page banner once; no "Read-only: Offline …" banner', () => {
    for (const id of ['offline', 'draft']) {
      const text = drawOffline(id)
      expect(count(text, pageOffline), id).toBe(1)
      expect(text, id).not.toContain(heldOffline)
      expect(text, id).not.toContain(`${readOnly}Offline`)
    }
  })

  it('a change request (V10-P04#2): the page banner once; no "Read-only" banner, no Photos hint, no drop zone', () => {
    const text = drawOffline('request')
    expect(count(text, pageOffline)).toBe(1)
    expect(text).not.toContain(heldOffline)
    expect(text).not.toContain(readOnly.trim())
    expect(text).not.toContain(EN[NS]!['new.photosAdd']!)
    // online, the same request still offers the drop zone
    expect(textOf(renderView(changeScreen.view as ComponentType<{ model: unknown }>, changeScreen.cases.find((item) => item.id === 'request')!.model))).toContain(EN[NS]!['new.photosAdd']!)
  })

  it('a draft’s Impact with chosen lines: no offline hint under them (the banner says it)', () => {
    const text = drawOffline('draft-impact')
    expect(count(text, pageOffline)).toBe(1)
    expect(text).not.toContain(heldOffline)
  })

  it('a reason that is not offline still shows its Read-only banner (a planner: no right)', () => {
    const model = changeScreen.cases.find((item) => item.id === 'planner')!.model
    expect(textOf(renderView(changeScreen.view as ComponentType<{ model: unknown }>, model))).toContain(readOnly.trim())
  })
})

describe('gh-b-45 — V02-P06#2: the desk’s note only for a reader who sees no price', () => {
  const desk = (over: Partial<DesignDeskModel> = {}): string =>
    textOf(render(createElement(DesignDeskView, { model: { prefix: '/w/demo', companyId: 'company-1', read: { status: 'ready', value: { asked: [], approvals: [], codes: [], floor: [] } }, pictures: null, mayPlace: true, mayAnswer: true, answer: null, taking: null, problem: null, place: null, ...over } })))
  const lead = EN['design-desk']!['intro.lead']!

  it('the wall is the price grain (money.price), never a role’s name', () => {
    expect(seesPrices(['orders.view', 'money.price'])).toBe(true)
    expect(seesPrices(['orders.view', 'money.cost'])).toBe(false)
    expect(seesPrices([])).toBe(false)
    expect(source('./home/design-desk/DesignDeskPage.tsx')).toContain('seesPrices: seesPrices(session.permissions)')
  })

  it('one who sees prices reads no note; one who sees none reads it, "You see no price." with it', () => {
    expect(desk({ seesPrices: true })).not.toContain(lead)
    expect(desk({ seesPrices: true })).not.toContain('You see no price')
    expect(desk({ seesPrices: false })).toContain(lead)
    expect(desk({ seesPrices: false })).toContain('You see no price.')
  })
})
