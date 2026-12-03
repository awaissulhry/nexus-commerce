import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import en from '../../../messages/en/floor-board.json'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { chainPieces, homeChainOf, lineOf, lotAt, mineStepOf, plusOf, reportBody, stepOf, undoOpen, undoPayload, UNDO_KIND, UNDO_MS, type LastReport } from '../chains/model'
import type { FloorBoard, FloorBoardCard } from './api'
import { basketPath, boardTabShown, chipsOf, columnsOf, customerCodeOf, firstChip, listOf, lookOf, READY_CHIP } from './model'
import { FloorBoardView, type FloorBoardModel } from './view/BoardView'
import { ChainView, type ChainModel } from '../chains/view/ChainView'
import { readPhoneChain } from '../chains/api'
import type { ApiClient } from '../../lib/api/client'

const dept = (number: number, name: string) => ({ id: `dept-${number}`, number, name, shortName: name, nameI18n: null, tone: 'blue', icon: 'ruler' })
const card = (code: string, extra: Partial<FloorBoardCard> = {}): FloorBoardCard => ({ bundleId: `bundle-${code}`, code, picture: null, customerCode: 'SEED', customer: { code: 'SEED' }, step: null, state: 'WAITING', flags: { first: false, late: false, problem: null }, team: null, worker: null, ...extra })

const board: FloorBoard = {
  columns: [
    { department: dept(2, 'Cutting'), baskets: [card('B-0433'), card('B-0431', { flags: { first: true } }), card('B-0432', { flags: { problem: { callId: 'c1' } } })] },
    { department: dept(4, 'Stitching'), baskets: [] },
  ],
  readyToShip: [card('B-0402')],
}

describe('owb-fl9 — the phone\'s Board', () => {
  it('is absent for a worker: only a team leader (floor.lead) has the tab', () => {
    expect(boardTabShown(['floor.work', 'production.scan'])).toBe(false)
    expect(boardTabShown(['floor.work', 'floor.lead'])).toBe(true)
    expect(en.leaderOnly).toMatch(/team leader/)
  })

  it('has a chip per department in use and Ready to ship, each with its count', () => {
    expect(chipsOf(board).map((chip) => [chip.key, chip.count])).toEqual([
      ['dept-2', 3],
      ['dept-4', 0],
      [READY_CHIP, 1],
    ])
    // owb-fl-lm7 (P/floor.js floorBoard): the phone's department even with no basket there; else the first chip with baskets.
    expect(firstChip(chipsOf(board), 'dept-4')).toBe('dept-4')
    expect(firstChip(chipsOf(board), 'dept-2')).toBe('dept-2')
    expect(firstChip(chipsOf(board), 'dept-9')).toBe('dept-2')
    expect(firstChip(chipsOf(board), null)).toBe('dept-2')
  })

  it('lists Do this first on top, then a problem, then by number; a tap opens the basket; the CODE only', () => {
    expect(listOf(board, 'dept-2').map((entry) => entry.code)).toEqual(['B-0431', 'B-0432', 'B-0433'])
    expect(listOf(board, READY_CHIP).map((entry) => entry.code)).toEqual(['B-0402'])
    expect(customerCodeOf(board.readyToShip[0]!)).toBe('SEED')
    expect(basketPath('B-0431')).toBe('/floor/basket/B-0431')
  })
})

describe('owb-fl-lm3a — the Board looks like the prototype', () => {
  it('a card as the leader\'s row: its department, state, Do this first, a problem; Ready to ship says so', () => {
    const look = lookOf(card('B-0431', { flags: { first: true, problem: { callId: 'c1' } }, state: 'WORKING', step: { operationId: 'op', department: dept(2, 'Cutting') } }), false, 'en')
    expect(look).toMatchObject({ code: 'B-0431', state: 'WORKING', first: true, problem: true })
    expect(look.dept?.no).toBe(2)
    expect(lookOf(card('B-0402'), true, 'en').state).toBe('READY')
    expect(lookOf(card('B-0403', { state: 'SOMETHING' }), false, 'en').state).toBe('WAITING')
  })

  it('a PC has a column per department in use and Ready to ship, in the list\'s order', () => {
    expect(columnsOf(board, 'en').map((column) => [column.key, column.cards.map((entry) => entry.code)])).toEqual([
      ['dept-2', ['B-0431', 'B-0432', 'B-0433']],
      ['dept-4', []],
      [READY_CHIP, ['B-0402']],
    ])
  })

  const draw = (extra: Partial<FloorBoardModel> = {}) =>
    renderToString(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board']) }, createElement(FloorBoardView, { model: { leader: true, scope: 'floor', chip: 'dept-2', board, state: 'ready', online: true, readAt: 0, ...extra }, onAction: () => undefined })),
    )

  it('draws the round chips with the phone list (the step a button) and the PC columns with their head band', () => {
    const html = draw()
    expect(html.match(/fw-fb-dchip /g)?.length).toBe(3)
    expect(html.match(/fw-ld-row-step/g)?.length).toBe(3)
    expect(html.match(/fw-fb-col-head/g)?.length).toBe(3)
    expect(html.match(/fw-fb-bcard /g)?.length).toBe(4)
    expect(html).toMatch(/aria-pressed="true"[^>]*>.*Whole floor/)
  })

  it('an empty department: only "No basket here now" (owb-fl-lm7: no second line)', () => {
    const html = draw({ chip: 'dept-4', scope: 'team' })
    expect(html).toContain(en.empty)
    expect(html).not.toContain('fw-ld-empty-next')
  })

  it('owb-fl-lm7: "My team" wears the team\'s badge, "Whole floor" the columns icon; each word on its own', () => {
    const html = draw({ team: { id: 'team-1', name: 'Team Noor' } })
    expect(html).toMatch(/fw-fb-scope-btn[^>]*>[\s\S]*?nds-floor-icon[\s\S]*?fw-ppic[^"]*is-team[\s\S]*?My team/)
    expect(html).toContain('lucide-columns3')
    expect(draw({ team: null })).toContain('lucide-users')
  })
})

describe('owb-fl9 — a chain on the floor: +12 and −12', () => {
  const chain = {
    steps: [
      { operationId: 'op-cut', name: 'Cutting', nameI18n: {}, waiting: 0, done: 48, slowest: false },
      { operationId: 'op-sew', name: 'Stitching', nameI18n: {}, waiting: 24, done: 24, slowest: true },
    ],
  }
  it('opens the step asked for, else this device\'s step, else the first with pieces waiting', () => {
    expect(stepOf(chain, 'op-cut')).toBe('op-cut')
    expect(stepOf(chain, null)).toBe('op-sew')
    expect(stepOf(chain, null, 'op-cut')).toBe('op-cut')
    expect(stepOf(chain, 'op-sew', 'op-cut')).toBe('op-sew')
    expect(stepOf(chain, null, 'op-gone')).toBe('op-sew')
    expect(stepOf({ steps: [] }, null)).toBeNull()
  })

  it('sends ONE report for +12 (one client id) and ONE undo for −12 (by the report\'s scan)', () => {
    expect(reportBody('line-1', 'op-sew', 'size-m', 'ev-1')).toEqual({ lineId: 'line-1', operationId: 'op-sew', workOrderSizeId: 'size-m', clientEventId: 'ev-1' })
    expect(UNDO_KIND).toBe('production.scan.undo')
    expect(undoPayload({ scanId: 'scan-9' })).toEqual({ scanId: 'scan-9' })
  })

  it('offers −12 only for that lot at that step, for today\'s two minutes', () => {
    const last: LastReport = { workOrderSizeId: 'size-m', operationId: 'op-sew', scanId: 'scan-9', quantity: 12, bundleCode: 'B-0500', at: 1_000 }
    expect(undoOpen(last, 'size-m', 'op-sew', 1_000 + UNDO_MS - 1)).toBe(true)
    expect(undoOpen(last, 'size-m', 'op-sew', 1_000 + UNDO_MS)).toBe(false)
    expect(undoOpen(last, 'size-l', 'op-sew', 2_000)).toBe(false)
    expect(undoOpen(null, 'size-m', 'op-sew', 2_000)).toBe(false)
  })

  it('reads a lot at a step, the "+" number, and the device\'s chain', () => {
    const lot = { workOrderSizeId: 'size-m', model: 'Hoodie Example', size: 'M', quantity: 48, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 48, waiting: 0 }] }
    expect(lotAt(lot, 'op-cut')).toEqual({ done: 48, waiting: 0, full: true })
    expect(plusOf(lot)).toBe(12)
    expect(plusOf({ bundleSize: undefined })).toBeNull()
    expect(lineOf({ line: { id: 'line-1' } }, null)).toBe('line-1')
    expect(lineOf(null, { line: null })).toBeNull()
    // owb-fl-lm3b: every step says "done / all pieces of the chain".
    expect(chainPieces({ lots: [lot, { ...lot, workOrderSizeId: 'size-l', quantity: 24 }] })).toBe(72)
    expect(chainPieces({ lots: [{ ...lot, quantity: undefined }] })).toBe(0)
  })
})

describe('owb-fl-lm3b — a chain on the floor looks like the prototype', () => {
  const chain = {
    line: { id: 'line-1', name: 'Team wear Example' },
    steps: [
      { operationId: 'op-cut', name: 'Cut the panels', nameI18n: {}, department: dept(2, 'Cutting'), waiting: 0, done: 48, slowest: false },
      { operationId: 'op-sew', name: 'Sew the body', nameI18n: {}, department: dept(4, 'Stitching'), waiting: 24, done: 24, slowest: true },
    ],
    lots: [{ workOrderSizeId: 'size-m', model: 'Hoodie Example', size: 'M', quantity: 48, bundleSize: 12, perStep: [{ operationId: 'op-cut', done: 48, waiting: 0 }, { operationId: 'op-sew', done: 24, waiting: 24 }] }],
  }
  const draw = (extra: Partial<ChainModel> = {}) =>
    renderToString(
      createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board']) }, createElement(ChainView, { model: { lineId: 'line-1', chain, step: 'op-sew', state: 'ready', online: true, last: null, now: 0, busy: null, problem: null, ...extra }, onAction: () => undefined })),
    )

  it('the head card (name · pieces), a chip a step (done / all), the open step\'s head with Slowest, the lot rows with +12 and a held −12', () => {
    const html = draw()
    expect(html).toContain('Team wear Example · 48 pieces')
    expect(html.match(/fw-fb-dchip /g)?.length).toBe(2)
    // owb-fl-lm7 (P/lines.js chainSteps): the chips and the open step's head say the STEP's name, not the department's.
    expect(html).toContain('Sew the body')
    expect(html).toMatch(/fw-ld-sec-title"><bdi>Sew the body<\/bdi>/)
    expect(html).not.toContain('>Stitching<')
    expect(html).toContain('24/48')
    // Pin moved (owr-s5-20 step 11, look W-8 (4), to the new truth): the floor says no "Slowest step" (the prototype says it in the office only).
    expect(html).not.toContain('Slowest step')
    expect(html).toContain('+12')
    expect(html).toMatch(/fw-fc-minus[^"]*"[^>]*aria-disabled="true"/)
  })

  it('owb-fl-lm7: the open step\'s head says "Mine" when it is this device\'s step', () => {
    expect(draw({ mine: 'op-sew' })).toContain(en.chain.mine)
    expect(draw({ mine: 'op-cut' })).not.toContain(en.chain.mine)
  })

  it('owb-fl-lm7: this device\'s step = the chain\'s step in the phone\'s department; the home part names it with done / all', () => {
    expect(mineStepOf(chain, 'dept-4')).toBe('op-sew')
    expect(mineStepOf(chain, 'dept-9')).toBeNull()
    expect(mineStepOf(chain, null)).toBeNull()
    // two steps in one department: the first not done for every piece
    const two = { ...chain, steps: [{ ...chain.steps[0]!, department: dept(4, 'Stitching') }, chain.steps[1]!] }
    expect(mineStepOf(two, 'dept-4')).toBe('op-sew')
    // owr-s5-f2 (pin moved; FLOOR finish audit row 5): the step carries its own translations, for the homes' chip in the floor's language
    expect(homeChainOf(chain, 'dept-4')).toEqual({ name: 'Team wear Example', step: { name: 'Sew the body', nameI18n: {}, department: dept(4, 'Stitching'), done: 24, total: 48 }, stepsDone: 1, steps: 2 })
    expect(homeChainOf(chain, null)).toMatchObject({ step: null, stepsDone: 1, steps: 2 })
  })

  it('owb-fl-lm7: a PHONE (no line of its own) has the site\'s first chain with a step in its department; none there, none', async () => {
    const other = { ...chain, line: { id: 'line-2', name: 'Other line' }, steps: [{ ...chain.steps[0]! }] }
    const asked: string[] = []
    const api = {
      get: async (path: string, options: { schema: { parse: (value: unknown) => unknown } }) => {
        asked.push(path)
        const answers: Record<string, unknown> = { '/production/chains': { lines: [{ id: 'line-2', code: 'L0', name: 'Other line' }, { id: 'line-1', code: 'L1', name: 'Team wear Example' }] }, '/production/chains/line-1': chain, '/production/chains/line-2': other }
        if (!(path in answers)) throw new Error(`unexpected ${path}`)
        return options.schema.parse(answers[path])
      },
    } as unknown as ApiClient
    const found = await readPhoneChain(api, 'dept-4')
    expect(found.ok && found.value?.lineId).toBe('line-1')
    expect(asked).toEqual(['/production/chains', '/production/chains/line-2', '/production/chains/line-1'])
    const none = await readPhoneChain(api, 'dept-9')
    expect(none.ok && none.value).toBeNull()
    // no department picked: nothing is read
    asked.length = 0
    expect(await readPhoneChain(api, null)).toEqual({ ok: true, value: null })
    expect(asked).toEqual([])
  })

  it('owb-fl-lm7: while a phone looks for its chain the page says it opens; a failed look offers Try again', () => {
    expect(draw({ lineId: null, searching: 'busy' })).toContain(en.loading)
    expect(draw({ lineId: null, searching: 'failed' })).toContain(en.retry)
    expect(draw({ lineId: null, searching: null })).toContain(en.chain.noLineTitle)
  })

  it('a phone of no chain: the empty card says it and the next step', () => {
    const html = draw({ lineId: null })
    expect(html).toContain(en.chain.noLineTitle)
    expect(html).toContain(en.chain.noLine)
  })
})
