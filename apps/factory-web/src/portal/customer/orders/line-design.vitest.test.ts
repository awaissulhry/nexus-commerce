import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import type { OrderLine } from './api'
import { designNameOf, designTypeOf, sameDesignName, sendDesign } from './line-design'
import { designLinesOf, takesDesign, waitsForMockup } from './line-waits'

const file = (name: string, type = '', body = 'made-up') => new File([body], name, { type })
const photo = { small: { url: 'https://pictures.example/jacket.jpg' } }
const line = (over: Partial<OrderLine> = {}): OrderLine => ({ id: 'l1', seq: 1, kind: 'GOODS', mockup: null, pictures: null, picture: null, ...over }) as unknown as OrderLine

describe('which line takes a design of its own', () => {
  it('one without a design, also when its product has a photo: such a line waits for nothing, and takes one all the same', () => {
    const withPhoto = line({ picture: photo } as never)
    expect([waitsForMockup(withPhoto), takesDesign(withPhoto)]).toEqual([false, true])
    expect([waitsForMockup(line()), takesDesign(line())]).toEqual([true, true])
  })

  it('none that has one, no fee, none that was taken out', () => {
    for (const over of [{ mockup: { name: 'made-up.pdf', pages: 1, fileId: 'f1' } }, { pictures: { front: photo, back: null } }, { kind: 'FEE' }, { takenOut: true }]) expect(takesDesign(line(over as never)), JSON.stringify(over)).toBe(false)
  })

  it('none after the customer’s yes to the design, and none once the order left the factory or ended', () => {
    const lines = [line({ picture: photo } as never), line({ id: 'l2', kind: 'FEE' } as never)]
    expect(designLinesOf(lines, 'confirmed', false).map((one) => one.id)).toEqual(['l1'])
    expect(designLinesOf(lines, 'confirmed', true)).toEqual([])
    for (const life of ['shipped', 'delivered', 'gone'] as const) expect(designLinesOf(lines, life, false)).toEqual([])
  })
})

describe('a design goes to its line', () => {
  it('is named by the product and its colour, as its rows are', () => {
    expect(designNameOf({ style: { id: 's', code: 'RS-1', name: 'Race suit' }, colourway: { id: 'c', code: 'RED', name: 'Red' }, description: null } as never)).toBe('Race suit · Red')
    expect(designNameOf({ style: null, colourway: null, description: ' Knee slider ' } as never)).toBe('Knee slider')
    expect(designNameOf(undefined)).toBe('')
    const line = (id: string, colour: string) => ({ id, style: { id: 's', code: 'RS-1', name: 'Race suit' }, colourway: { id: colour, code: colour, name: colour }, description: null }) as never
    expect(sameDesignName([line('1', 'Red'), line('2', 'Blue')], line('1', 'Red'))).toBe(false)
    expect(sameDesignName([line('1', 'Red'), line('2', 'Red')], line('1', 'Red'))).toBe(true)
  })

  it('is a PDF, a JPG or a PNG: by what the device says, or by its name when it says nothing', () => {
    expect([file('a.pdf', 'application/pdf'), file('a.PNG'), file('a.jpeg', 'application/octet-stream')].map(designTypeOf)).toEqual(['application/pdf', 'image/png', 'image/jpeg'])
    expect([file('a.heic', 'image/heic'), file('a.pdf', 'text/plain'), file('a'), file('a.docx')].map(designTypeOf)).toEqual([null, null, null, null])
  })

  it('goes as the design of THIS line, with its type and its name', async () => {
    const add = vi.fn(async (_file: File, _place: unknown, _name: string) => ({ status: 'AVAILABLE', id: 'f1' }))
    expect(await sendDesign(file('front.png'), 'l2', add)).toEqual({ state: 'on', fileId: 'f1' })
    expect(add.mock.calls[0]!.slice(1)).toEqual([{ group: 'LINES', lineId: 'l2', mockup: true }, 'front.png'])
    expect(add.mock.calls[0]![0].type).toBe('image/png')
    await sendDesign(file('front.png'), 'l2', add, 'Race suit front.png')
    expect(add.mock.calls[1]![2]).toBe('Race suit front.png')
  })

  it('says when the virus check still holds it, and sends nothing that is no design', async () => {
    expect(await sendDesign(file('a.jpg', 'image/jpeg'), 'l1', async () => ({ status: 'SCANNING', id: 'f1' }))).toEqual({ state: 'held', fileId: 'f1' })
    const add = vi.fn(async () => ({ status: 'AVAILABLE' }))
    expect(await sendDesign(file('a.docx'), 'l1', add)).toEqual({ state: 'no', why: { key: 'type' } })
    expect(add).not.toHaveBeenCalled()
  })

  it('a refusal is the server’s own sentence; a fault that passes says to try again', async () => {
    const closed = new ApiError('conflict', 409, 'invalid_state', 'This order is closed: no file can be added.')
    expect(await sendDesign(file('a.png'), 'l1', async () => Promise.reject(closed))).toEqual({ state: 'no', why: { words: 'This order is closed: no file can be added.' } })
    expect(await sendDesign(file('a.png'), 'l1', async () => Promise.reject(new TypeError('made-up: no network')))).toEqual({ state: 'no', why: { key: 'again' } })
  })
})
