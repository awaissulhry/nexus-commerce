import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import type { OrderLine } from './api'
import { linesToLookAt } from './approved-design'
import { orderRecord, PREFIX } from './design-data'
import { takesDesign } from './line-waits'
import { waitingHrefOf } from '../production/model'
import type { OrderRecordViewModel } from './view/OrderRecordView'
import { OverviewTab } from './view/OverviewTab'

const photo = { small: { url: 'https://pictures.example/jacket.jpg' } }
const line = (over: Partial<OrderLine> = {}): OrderLine => ({ id: 'l1', seq: 1, kind: 'GOODS', mockup: null, pictures: null, picture: null, ...over }) as unknown as OrderLine
const forOne = { lineId: 'l1', fileId: 'f-one', name: 'Team design.pdf' }
const forTwo = { lineId: 'l2', fileId: 'f-two', name: 'Second jacket.png' }

describe('the design that the customer said yes to', () => {
  it('is what a line without a design of its own shows, each its own, also over the photo of its product; a line that it is not about keeps its photo', () => {
    const shirt = line({ id: 'l3', picture: photo } as never)
    const shown = linesToLookAt([line(), line({ id: 'l2', picture: photo } as never), shirt], [forOne, forTwo])
    expect(shown.map((one) => one.mockup)).toEqual([{ name: 'Team design.pdf', pages: 1, fileId: 'f-one' }, { name: 'Second jacket.png', pages: 1, fileId: 'f-two' }, null])
    expect(shown[2]).toBe(shirt)
  })

  it('never takes the place of a design of the line itself', () => {
    const own = line({ mockup: { name: 'own.pdf', pages: 1, fileId: 'f-own' } } as never)
    const pair = line({ id: 'l2', pictures: { front: photo, back: null } } as never)
    expect(linesToLookAt([own, pair], [forOne, forTwo])).toEqual([own, pair])
    const lines = [line()]
    expect(linesToLookAt(lines, undefined)).toBe(lines)
    expect(linesToLookAt(lines, [])).toBe(lines)
  })

  it('is only for looking: the line itself still has no design of its own', () => {
    const lines = [line()]
    linesToLookAt(lines, [forOne])
    expect(takesDesign(lines[0]!)).toBe(true)
  })

  it('the page of the order draws it and asks for no picture', () => {
    const record = orderRecord({ designApproved: true, approvedDesigns: orderRecord().lines.map((one) => ({ ...forOne, lineId: one.id })) } as never)
    const bare = { ...record, lines: record.lines.map((one) => ({ ...one, mockup: null, pictures: null, picture: null })) }
    const draw = (one: typeof bare) => {
      const model = {
        state: 'ready', record: one, tab: 'overview', prefix: PREFIX, offlineSince: null, notice: null, revision: { state: 'ready', page: null }, reconfirmHeld: null, progress: { state: 'hidden', read: null }, requests: { state: 'ready', items: [] },
        withdrawHeld: null, pay: {}, fileHeld: null, openLine: null, copied: null, dialog: null, production: { state: 'hidden', read: null }, waitingHref: waitingHrefOf(PREFIX),
        files: { read: null, problem: null, selected: [], canShare: false, face: 'customer', notFound: false, portal: { asks: [], may: null } },
        page: { message: { model: null, actions: {} }, waits: { rows: { forYou: [], onOther: [] }, open: false, onShow: () => undefined, onClose: () => undefined, doors: {}, onAllChanges: () => undefined } },
      } as unknown as OrderRecordViewModel
      return textOf(render(createElement(OverviewTab, { model, record: one, actions: { onPicture: () => undefined } })))
    }
    expect(draw(bare)).toContain('Team design.pdf')
    expect(draw(bare)).not.toContain('No picture yet')
    expect(draw({ ...bare, order: { ...bare.order, approvedDesigns: [] } })).toContain('No picture yet')
  })
})
