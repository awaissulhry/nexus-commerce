import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { basketHomeSchema, basketReadSchema, basketTeamSchema, type BasketRow } from './api'
import { basketHome, basketRead, FRAME, STITCHING } from './fixtures'
import { BasketCard } from './home/view/BasketCard'
import { BasketHomeView, type BasketHomeViewModel } from './home/view/BasketHomeView'
import { deptOf, homeOf } from './model'
import { subLineOf } from './row-words'
import { floorChainSchema } from '../chains/api'
import { homeChainOf } from '../chains/model'

/**
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md G6, rows 1, 31) — the server's new row fields as the floor draws them: the prototype's
 * sub-line under a basket's number ("SEED-C1 · Race suit No. 19", "… · 20 pieces"), the person who holds it ("Mine" for the
 * reader's own), "New design" from the row's own flag, a For-you line's picture, the home's Chains part with its customer code and
 * picture. Every new field is optional: an older server's answer still parses.
 */

const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) }, element))
const pieces = (count: number) => `${count} pieces`
const PICTURE = { fileId: 'file-9', src: 'https://files.example.com/b-0405.jpg', expiresAt: '2026-11-28T12:00:00.000Z' }
const row = (extra: Partial<BasketRow> = {}): BasketRow => ({ ...basketHome().here[0]!, ...extra })

describe('the sub-line (P/fplus.js fLab)', () => {
  it('says the code (where asked), what the basket is, and its pieces when not one garment', () => {
    expect(subLineOf({ code: 'SEED-C1', label: 'Race suit No. 19', pieces: null }, pieces)).toEqual({ name: 'SEED-C1 · Race suit No. 19', end: null })
    expect(subLineOf({ label: 'Knee slider, molded', pieces: 20 }, pieces)).toEqual({ name: 'Knee slider, molded', end: '20 pieces' })
    expect(subLineOf({ code: 'SEED-C1', label: null, pieces: null }, pieces)).toEqual({ name: 'SEED-C1', end: null })
  })

  it('says nothing when there is nothing to say (no empty line)', () => {
    expect(subLineOf({ code: ' ', label: null, pieces: null }, pieces)).toBeNull()
    expect(subLineOf({ label: null, pieces: 3 }, pieces)).toEqual({ name: '', end: '3 pieces' })
  })
})

describe('the new fields are optional (an older server, another screen\'s fixture)', () => {
  it('an older home, team and basket answer parse; the rows read no label, worker or new design', () => {
    const home = basketHomeSchema.parse(basketHome())
    expect(home.here[0]!.label).toBeUndefined()
    expect(home.here[0]!.worker).toBeUndefined()
    expect(home.here[0]!.flags.newDesign).toBeUndefined()
    expect(home.forYou[0]!.picture).toBeUndefined()
    expect(basketReadSchema.parse(basketRead()).basket!.worker).toBeUndefined()
    const team = basketTeamSchema.parse({ team: null, numbers: { working: 0, waiting: 0, late: 0, problem: 0 }, forYou: [], orders: [{ salesOrderId: 'so-1', customerCode: 'SEED-C1', picture: null, baskets: [] }], people: [], doneToday: 0 })
    expect(team.orders[0]).toMatchObject({ customerCode: 'SEED-C1' })
    expect(team.orders[0]!.subject).toBeUndefined()
  })

  it('a new answer: the worker without `mine` reads as not mine; a For-you picture with no address yet is none', () => {
    const home = basketHomeSchema.parse({
      ...basketHome(),
      here: [{ ...basketHome().here[0]!, label: 'Race suit No. 19', pieces: null, worker: { name: 'Petra Printer' }, flags: { first: false, late: true, problem: false, newDesign: true } }],
      forYou: [{ ...basketHome().forYou[0]!, picture: { fileId: 'file-1', src: null } }, { ...basketHome().forYou[1]!, picture: PICTURE }],
    })
    expect(home.here[0]).toMatchObject({ label: 'Race suit No. 19', pieces: null, worker: { name: 'Petra Printer', mine: false }, flags: { newDesign: true } })
    expect(home.forYou[0]!.picture).toBeNull()
    expect(home.forYou[1]!.picture).toMatchObject({ src: PICTURE.src })
  })
})

describe('the home card and the home (look G6, rows 1, 31)', () => {
  it('the card: code, then "SEED-C1 · what it is · n pieces", the state, New design, Late, then who holds it', () => {
    const card = row({ label: 'Knee slider, molded', pieces: 20, worker: { name: 'Petra Printer', mine: false }, state: 'WORKING', flags: { first: false, late: true, problem: false, newDesign: true } })
    const html = draw(createElement(BasketCard, { row: card, locale: 'en', now: 0, newDesign: false, onOpen: () => undefined }))
    const order = ['B-0431', 'SEED-C1 · Knee slider, molded', '· </span>20 pieces', 'Working', 'New design', 'Late', 'Petra'].map((word) => html.indexOf(word))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(html).not.toContain('Petra Printer')
  })

  it('owb-fl-lm10 row 1: New design is the yellow group tone at a flag\'s size (P `.fstate.t-yellow`); the picture 80 px', () => {
    const card = row({ state: 'WORKING', flags: { first: false, late: false, problem: false, newDesign: true } })
    const html = draw(createElement(BasketCard, { row: card, locale: 'en', now: 0, newDesign: false, onOpen: () => undefined }))
    const flag = html.slice(html.lastIndexOf('<span class="fw-bk-flag', html.indexOf('New design')), html.indexOf('New design'))
    expect(flag).toContain('fw-bk-flag fw-bk-flag-tone fw-dept-tone-yellow')
    expect(html).not.toContain('data-tone="warning"')
    expect(html).toContain('fw-rpic-board')
    expect(readFileSync(new URL('./home/view/home.css', import.meta.url), 'utf8')).toContain('.fw-bkc-pic .fw-rpic-board {\n  --fw-rpic-size: 80px;')
  })

  it('the reader\'s own basket says "Mine" (Italian: "Mio"); the pieces in the page\'s language', () => {
    const card = row({ label: 'Saponetta', pieces: 2, worker: { name: 'Omar Operator', mine: true } })
    expect(draw(createElement(BasketCard, { row: card, locale: 'en', now: 0, newDesign: false, onOpen: () => undefined }))).toContain('Mine')
    const it = draw(createElement(BasketCard, { row: card, locale: 'it', now: 0, newDesign: false, onOpen: () => undefined }), 'it')
    expect(it).toContain('Mio')
    expect(it).toContain('2 pezzi')
  })

  it('a For-you line draws its basket\'s picture; the Chains part its customer code, its picture and "+n" more models', () => {
    const lists = homeOf({ ...basketHome(), forYou: [{ ...basketHome().forYou[1]!, picture: PICTURE }] }, [])
    const model: BasketHomeViewModel = {
      frame: FRAME,
      pick: { current: deptOf(STITCHING, 'en'), open: false, departments: [deptOf(STITCHING, 'en')!], stations: null, problem: null, busy: false },
      state: 'ready',
      lists,
      locale: 'en',
      readAt: 0,
      flash: null,
      chain: { name: 'Team wear', customer: 'SEED-C4', picture: { fileId: 'file-c', src: 'https://files.example.com/hoodie.jpg' }, more: 1, step: { name: 'Sleeves and finish', department: null, done: 36, total: 96 }, stepsDone: 1, steps: 6 },
    }
    const html = draw(createElement(BasketHomeView, { model, onAction: () => undefined }))
    expect(html).toContain(PICTURE.src)
    expect(html).toContain('SEED-C4 · Team wear')
    expect(html).toContain('https://files.example.com/hoodie.jpg')
    expect(html).toContain('+1')
    expect(html).toContain('36/96')
  })

  it('homeChainOf carries the chain\'s customer code and its first picture ("+n" more)', () => {
    const chain = floorChainSchema.parse({
      line: { id: 'line-1', name: 'Team wear' },
      customerCodes: ['SEED-C4'],
      pictures: [{ fileId: 'file-h', src: 'https://files.example.com/hoodie.jpg' }, { fileId: 'file-t', src: 'https://files.example.com/tee.jpg' }],
      steps: [{ operationId: 'op-1', name: 'Cut the panels', department: null, waiting: 0, done: 96, slowest: false }],
      lots: [],
    })
    expect(homeChainOf(chain, null)).toMatchObject({ name: 'Team wear', customer: 'SEED-C4', picture: { fileId: 'file-h' }, more: 1 })
    const older = homeChainOf(floorChainSchema.parse({ line: { id: 'line-1', name: 'Team wear' }, steps: [], lots: [] }), null)
    expect(older).toEqual({ name: 'Team wear', step: null, stepsDone: 0, steps: 0 })
  })
})
