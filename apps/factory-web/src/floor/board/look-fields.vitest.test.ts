import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { floorChainSchema } from '../chains/api'
import { chainCustomerOf, chainPicturesOf } from '../chains/model'
import { ChainView } from '../chains/view/ChainView'
import { floorBoardSchema, type FloorBoardCard } from './api'
import { lookOf } from './model'
import { FloorBoardView } from './view/BoardView'

/**
 * owb-fl-lm8 (S5 LM round 2; LF look/S5.md G6, row 31) — the Board's cards and the chain with the server's new fields: what the basket
 * is (its label and pieces), a new design, "Mine"; the chain's customers by CODE and its model pictures (a picture with no address
 * yet is none). Every new field is optional: an older answer parses as before.
 */

const dept = { id: 'dept-3', number: 3, name: 'Patchwork & printing', shortName: 'Patch & print', nameI18n: null, tone: 'pink', icon: 'layers' }
const card = (extra: Partial<FloorBoardCard> = {}): FloorBoardCard => ({ bundleId: 'bundle-1', code: 'B-0405', picture: null, customerCode: 'SEED-C1', customer: { code: 'SEED-C1' }, step: { operationId: 'op-3', department: dept }, state: 'WORKING', flags: { first: false, late: true, problem: null }, team: null, worker: null, ...extra })
const draw = (element: ReturnType<typeof createElement>) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board']) }, element))

describe('a Board card (look G6)', () => {
  it('the look carries what the basket is, a new design and "Mine"; an older card none of them', () => {
    expect(lookOf(card({ label: 'Race suit No. 19', pieces: null, flags: { newDesign: true }, worker: { name: 'Tilde Team-leader', mine: true } }), false, 'en')).toMatchObject({ label: 'Race suit No. 19', pieces: null, newDesign: true, mine: true, worker: 'Tilde Team-leader' })
    expect(lookOf(card(), false, 'en')).toMatchObject({ label: null, pieces: null, newDesign: false, mine: false })
    expect(floorBoardSchema.parse({ columns: [{ department: dept, baskets: [card({ label: 'Knee slider, molded', pieces: 20 })] }], readyToShip: [] }).columns[0]!.baskets[0]).toMatchObject({ label: 'Knee slider, molded', pieces: 20 })
  })

  it('the PC column card: the number, what it is ("· 20 pieces"), the customer\'s CODE, then the person ("Mine")', () => {
    const board = { columns: [{ department: dept, baskets: [card({ label: 'Knee slider, molded', pieces: 20, worker: { name: 'Omar Operator', mine: true } })] }], readyToShip: [] }
    const html = draw(createElement(FloorBoardView, { model: { leader: true, scope: 'floor', chip: 'dept-3', board, state: 'ready', online: true, readAt: 0 }, onAction: () => undefined }))
    const part = html.slice(html.indexOf('fw-fb-bcard'))
    const order = ['B-0405', 'Knee slider, molded', '· </span>20 pieces', 'SEED-C1', 'Mine'].map((word) => part.indexOf(word))
    expect(order.every((at) => at >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // The phone's rows say it too (the leader's row under its number).
    expect(html.slice(0, html.indexOf('fw-fb-pc'))).toContain('Knee slider, molded')
  })
})

describe('the chain (look row 31)', () => {
  const answer = {
    line: { id: 'line-1', name: 'Team wear — hoodies and T-shirts' },
    customerCodes: ['SEED-C4'],
    pictures: [
      { fileId: 'file-h', src: 'https://files.example.com/hoodie.jpg' },
      { fileId: 'file-t', src: 'https://files.example.com/tee.jpg' },
      { fileId: 'file-x', src: null },
    ],
    steps: [{ operationId: 'op-sew', name: 'Sew the body', department: null, waiting: 12, done: 48, slowest: false }],
    lots: [{ workOrderSizeId: 'cell-s', model: 'HOODIE', size: 'S', perStep: [{ operationId: 'op-sew', done: 12, waiting: 0 }], picture: { fileId: 'file-h', src: 'https://files.example.com/hoodie.jpg' } }],
  }

  it('reads the customers\' CODE and the pictures with an address; an older answer reads none', () => {
    const chain = floorChainSchema.parse(answer)
    expect(chainCustomerOf(chain)).toBe('SEED-C4')
    expect(chainPicturesOf(chain).map((picture) => picture.fileId)).toEqual(['file-h', 'file-t'])
    expect(chain.lots[0]!.picture).toMatchObject({ fileId: 'file-h' })
    const older = floorChainSchema.parse({ line: answer.line, steps: answer.steps, lots: [{ ...answer.lots[0]!, picture: undefined }] })
    expect(chainCustomerOf(older)).toBe('')
    expect(chainPicturesOf(older)).toEqual([])
    expect(floorChainSchema.parse({ ...answer, customerCodes: ['SEED-C4', 'SEED-C2'] }).customerCodes).toEqual(['SEED-C4', 'SEED-C2'])
  })

  it('the head card shows the model pictures and the customer\'s code above the name; a lot its picture first', () => {
    const chain = floorChainSchema.parse(answer)
    const html = draw(createElement(ChainView, { model: { lineId: 'line-1', chain, step: 'op-sew', state: 'ready', online: true, last: null, now: 0, busy: null, problem: null }, onAction: () => undefined }))
    expect(html).toContain('https://files.example.com/tee.jpg')
    // The pictures (their alt names the line), then the customer's code, then the name's heading.
    const head = ['https://files.example.com/hoodie.jpg', 'SEED-C4', 'fw-fc-hero-name'].map((word) => html.indexOf(word))
    expect(head.every((at) => at > 0)).toBe(true)
    expect([...head].sort((a, b) => a - b)).toEqual(head)
    expect(html).toContain('fw-fc-lotpic')
    expect(html).not.toContain('file-x')
  })
})
