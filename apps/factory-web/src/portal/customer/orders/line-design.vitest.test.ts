import { createElement } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError, networkError } from '../../../lib/api/errors'
import { askTwice } from '../../../lib/api/sure'
import { render } from '../../../lib/record-thread/parts/testing'
import { placedIn, useFilesTabActs } from './files-tab'
import type { OrderLine } from './api'
import { designNameOf, designTypeOf, kindOf, sameDesignName, sendDesign, trueName } from './line-design'
import { designLinesOf, takesDesign, waitsForMockup } from './line-waits'

/** How each kind begins. */
const BEGINS: Readonly<Record<string, readonly number[]>> = { pdf: [0x25, 0x50, 0x44, 0x46, 0x2d], png: [0x89, 0x50, 0x4e, 0x47], jpg: [0xff, 0xd8, 0xff], jpeg: [0xff, 0xd8, 0xff] }
const file = (name: string, type = '', begins = BEGINS[name.split('.').pop()!.toLowerCase()] ?? [0x68, 0x69]) => new File([new Uint8Array([...begins, 1, 2, 3])], name, { type })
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
    // Some devices have a word of their own for it: then the name says it.
    expect([file('a.jpg', 'image/jpg'), file('a.pdf', 'application/x-pdf')].map(designTypeOf)).toEqual(['image/jpeg', 'application/pdf'])
    expect([file('a.heic', 'image/heic'), file('a'), file('a.docx'), file('a', 'application/x-pdf')].map(designTypeOf)).toEqual([null, null, null, null])
  })

  it('is what is in it, not what it is called: words named "front.pdf" are no design, and a JPG called PNG goes as a JPG', async () => {
    const add = vi.fn(async (_file: File) => ({ status: 'AVAILABLE', id: 'f1' }))
    expect(await sendDesign(file('front.pdf', 'application/pdf', [0x48, 0x69]), 'l1', add)).toEqual({ state: 'no', why: { key: 'type' } })
    expect(add).not.toHaveBeenCalled()
    await sendDesign(file('front.png', 'image/png', BEGINS.jpg), 'l1', add)
    expect(add.mock.calls[0]![0].type).toBe('image/jpeg')
    // Its name says so too: it opens where its name sends it.
    expect([add.mock.calls[0]![0].name, (add.mock.calls[0] as unknown[])[2]]).toEqual(['front.jpg', 'front.jpg'])
    expect(await kindOf(new Blob([new Uint8Array([10, 10, ...BEGINS.pdf!])]))).toBe('application/pdf')
  })

  it('keeps its name; only a wrong ending is put right, and a missing one added', () => {
    expect([trueName('front.pdf', 'application/pdf'), trueName('front.JPEG', 'image/jpeg'), trueName('front.pdf', 'image/jpeg'), trueName('v1.2 front', 'image/png'), trueName('a.b.png', 'application/pdf'), trueName('front.v2', 'image/png')]).toEqual(['front.pdf', 'front.JPEG', 'front.jpg', 'v1.2 front.png', 'a.b.pdf', 'front.v2.png'])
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
    expect(await sendDesign(file('a.jpg', 'image/jpeg'), 'l1', async () => ({ status: 'QUARANTINED', id: 'f1', held: true }))).toEqual({ state: 'held', fileId: 'f1' })
    // It did not arrive whole, or it is not safe: nothing will show later.
    expect(await sendDesign(file('a.jpg', 'image/jpeg'), 'l1', async () => ({ status: 'QUARANTINED', id: 'f1', held: false }))).toEqual({ state: 'no', why: { key: 'bad' } })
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

describe('the window for a design', () => {
  const open = { fileName: 'front.pdf', name: 'front.pdf', group: 'LINES' as const, lineId: null, busy: false, problem: 'needLine' as const, failed: false, mockup: true }

  it('stays the window for a design when its product is chosen, and when another one is', () => {
    const chosen = placedIn(open, { group: 'LINES', lineId: 'l1' })
    expect(chosen).toMatchObject({ mockup: true, lineId: 'l1', problem: null, fileName: 'front.pdf' })
    expect(placedIn(chosen, { group: 'LINES', lineId: 'l2' })).toMatchObject({ mockup: true, lineId: 'l2' })
  })

  it('a plain file stays a plain file, and a file for the whole order is no design', () => {
    expect(placedIn({ ...open, mockup: false }, { group: 'LINES', lineId: 'l1' }).mockup).toBe(false)
    expect(placedIn(open, { group: 'ORDER', lineId: 'l1' })).toMatchObject({ mockup: false, lineId: null, group: 'ORDER' })
  })
})

describe('a design whose answer is lost', () => {
  const LINE = 'l1'
  /** The acts of the Files tab, with a server of our own behind `add`. */
  function tab(over: { readonly add: () => Promise<{ readonly status: string; readonly id?: string }>; readonly designOn?: (lineId: string) => Promise<string | null>; readonly onDesign?: () => unknown }) {
    const onDesign = vi.fn(over.onDesign ?? (() => undefined))
    let acts: ReturnType<typeof useFilesTabActs> | undefined
    function Probe() {
      acts = useFilesTabActs({ api: {} as ApiClient, orderId: 'o1', side: { asks: [], may: { add: true, ask: true, zip: true } }, held: null, reload: () => undefined, port: { add: over.add } as never, onDesign, ...(over.designOn ? { designOn: over.designOn } : {}) })
      return null
    }
    render(createElement(Probe))
    return { put: () => acts!.actions.onDesignNow!(LINE, file('front.pdf', 'application/pdf')), goes: () => acts!.actions.designGoes!(LINE), onDesign }
  }
  /** What the sending says when the last answer was lost twice. */
  const lost = async (): Promise<never> => askTwice(async () => Promise.reject(networkError('made-up')), 'f9', 0) as Promise<never>

  it('and that is on the product all the same is said to be there, with its Undo: nobody sends it again', async () => {
    const { put, onDesign } = tab({ add: lost, designOn: async () => 'f9' })
    expect(await put()).toEqual({ state: 'on', fileId: 'f9' })
    expect(onDesign.mock.calls).toEqual([[LINE, { state: 'on', fileId: 'f9' }]])
  })

  it('is never called "did not arrive" when nobody knows it', async () => {
    for (const designOn of [async () => null, async () => Promise.reject(networkError('made-up'))]) {
      const { put, onDesign } = tab({ add: lost, designOn })
      expect(await put()).toEqual({ state: 'no', why: { key: 'unsure' } })
      expect(onDesign).not.toHaveBeenCalled()
    }
    // A colleague's design is there instead: it is not said to be this one, and nobody gets an Undo for it.
    const other = tab({ add: lost, designOn: async () => 'f-colleague' })
    expect(await other.put()).toEqual({ state: 'no', why: { key: 'unsure' } })
    expect(other.onDesign).not.toHaveBeenCalled()
    // The second answer was clear, and the line is read without it: that is the reason.
    const closed = new ApiError('conflict', 409, 'invalid_state', 'This order is closed: no file can be added.')
    let turn = 0
    const thenClosed = async (): Promise<never> => askTwice(async () => Promise.reject(turn++ === 0 ? networkError('made-up') : closed), 'f9', 0) as Promise<never>
    expect(await tab({ add: thenClosed, designOn: async () => null }).put()).toEqual({ state: 'no', why: { words: 'This order is closed: no file can be added.' } })
    // The bytes did not go: this one is known, and it can be sent again.
    expect(await tab({ add: async () => Promise.reject(networkError('made-up')), designOn: async () => 'f9' }).put()).toEqual({ state: 'no', why: { key: 'again' } })
  })

  it('one at a time for a product: a second one waits until the order is read again', async () => {
    let read = () => undefined as void
    const { put, goes } = tab({ add: async () => ({ status: 'AVAILABLE', id: 'f1' }), onDesign: () => new Promise<void>((resolve) => (read = resolve)) })
    const first = put()
    expect(goes()).toBe(true)
    expect(await put()).toEqual({ state: 'no', why: { key: 'going' } })
    await vi.waitFor(() => expect(read).not.toBe(undefined))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(goes()).toBe(true)
    read()
    expect(await first).toEqual({ state: 'on', fileId: 'f1' })
    expect(goes()).toBe(false)
  })
})
