import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { returnsWordsFor } from '../words'
import { ApiError, errorKindFor, networkError } from '../../api/errors'
import { draftOwner, keepPhotos, memoryDrafts, type DraftKeeper } from './keeper'
import {
  BLANK_DRAFT,
  blankRow,
  changedRow,
  createBodyOf,
  draftHasWork,
  draftStands,
  orderGroupsOf,
  photoRefusal,
  photoTypeOf,
  refreshed,
  refusalOfChange,
  refusedRows,
  reopened,
  rowNeeds,
  seededPickOf,
  sendHeld,
  stepsAfter,
  unanswered,
  withCustomer,
  withCopy,
  withItems,
  withRow,
  withoutRow,
  type DeliveredItem,
  type DraftFile,
  type DraftRow,
  type ReturnDraft,
} from './model'
import { saysNotMade, sendDraft, type SendPorts } from './send'

/** s4 (N29) — "New return or claim", the pure rules: no network, made-up items. */

const delivered = (key: string, over: Partial<DeliveredItem> = {}): DeliveredItem => ({
  key,
  invoiceLineId: key,
  salesOrderLineId: `so-${key}`,
  size: '52',
  description: 'Touring jacket, black',
  order: { id: 'o13', label: { en: 'Your order 13', it: 'Il vostro ordine 13' } },
  canReturn: 2,
  deliveredOn: '2026-12-01',
  warning: null,
  ...over,
})
const photo = (id: string): DraftFile => ({ id, name: `${id}.jpg`, type: 'image/jpeg', size: 1000 })
const sold = (key: string, item: DeliveredItem, over: Partial<DraftRow> = {}): DraftRow => ({ ...blankRow(key), item: { kind: 'SOLD', item }, pieces: 1, reason: 'DEFECT', ...over })
const free = (key: string, words: string, over: Partial<DraftRow> = {}): DraftRow => ({ ...blankRow(key), item: { kind: 'FREE', words }, pieces: 1, reason: 'OTHER', ...over })
const draftOf = (rows: readonly DraftRow[], over: Partial<ReturnDraft> = {}): ReturnDraft => ({ ...BLANK_DRAFT, rows, ...over })
const refusalOf = (status: number) => new ApiError(errorKindFor(status), status, 'x', 'x')
const REASONS = [
  { code: 'DEFECT', words: { en: 'Defect', it: 'Difetto' }, needsNote: false },
  { code: 'OTHER', words: { en: 'Other', it: 'Altro' }, needsNote: true },
]

describe('s4 N29 — the draft', () => {
  it('holds only rows with something in them: a first cell makes the row, the last one emptied takes it away', () => {
    const one = withRow(BLANK_DRAFT, 'new:1', [{ column: 'item', item: { kind: 'FREE', words: ' Zip pull missing ' } }])
    expect(one.rows).toEqual([{ ...blankRow('new:1'), item: { kind: 'FREE', words: 'Zip pull missing' }, pieces: 1 }])
    const gone = withRow(one, 'new:1', [{ column: 'item', item: null }, { column: 'pieces', pieces: null }])
    expect(gone.rows).toEqual([])
    expect(draftHasWork(gone)).toBe(false)
    expect(draftHasWork({ ...gone, message: 'Please call' })).toBe(true)
  })

  it('an item picked takes at most the pieces that may come back', () => {
    const item = delivered('a', { canReturn: 2 })
    expect(changedRow({ ...blankRow('1'), pieces: 5 }, { column: 'item', item: { kind: 'SOLD', item } }).pieces).toBe(2)
    expect(changedRow(blankRow('1'), { column: 'item', item: { kind: 'SOLD', item } }).pieces).toBe(1)
  })

  it('refuses in words: an item whose only piece another row holds, one asked already, more pieces than may come back, a negative amount', () => {
    const rows = [sold('1', delivered('a')), blankRow('2')]
    const one = delivered('z', { canReturn: 1 })
    expect(refusalOfChange([sold('1', one), blankRow('2')], '2', { column: 'item', item: { kind: 'SOLD', item: one } })).toEqual({ key: 'refused.twin', params: { row: 1 } })
    expect(refusalOfChange(rows, '2', { column: 'item', item: { kind: 'SOLD', item: delivered('b', { canReturn: 0 }) } })).toEqual({ key: 'refused.asked' })
    expect(refusalOfChange(rows, '1', { column: 'pieces', pieces: 3 })).toEqual({ key: 'refused.most', params: { count: 2 } })
    expect(refusalOfChange(rows, '1', { column: 'pieces', pieces: 1.5 })).toEqual({ key: 'refused.pieces' })
    expect(refusalOfChange(rows, '1', { column: 'amount', amount: -1 })).toEqual({ key: 'refused.amount' })
    expect(refusalOfChange([free('3', 'x')], '3', { column: 'pieces', pieces: 40 })).toBeNull()
    expect(refusalOfChange(rows, '1', { column: 'item', item: { kind: 'SOLD', item: delivered('a') } })).toBeNull()
  })

  it('two garments of one size with two faults are two rows: each its own reason and words, together never above what may come back', () => {
    const item = delivered('a') // two of them may come back
    const pick = { column: 'item', item: { kind: 'SOLD', item } } as const
    // Row 1 has both: one of them comes over to the new row.
    const both = draftOf([sold('1', item, { pieces: 2, reason: 'DEFECT', note: 'The zip is stuck' })])
    expect(refusalOfChange(both.rows, '2', pick)).toBeNull()
    const two = withRow(withRow(both, '2', [pick]), '2', [{ column: 'reason', code: 'DEFECT' }, { column: 'note', text: 'A seam is open' }])
    expect(two.rows.map((row) => [row.key, row.pieces, row.note])).toEqual([['1', 1, 'The zip is stuck'], ['2', 1, 'A seam is open']])
    expect(sendHeld('portal', two, REASONS)).toBeNull()
    // Never three of two, whichever row asks.
    expect(refusalOfChange(two.rows, '2', { column: 'pieces', pieces: 2 })).toEqual({ key: 'refused.mostHere', params: { count: 2, others: 1 } })
    expect(refusalOfChange(two.rows, '3', pick)).toEqual({ key: 'refused.twin', params: { row: 1 } })
    // A draft opened again when fewer are left: both rows say it, and it does not go.
    expect(sendHeld('portal', refreshed(two, [delivered('a', { canReturn: 1 })]), REASONS)).toEqual({ key: 'needs.rows', params: { count: 2, rows: '1, 2' } })
    // Taken out again, the first row may have both.
    expect(refusalOfChange(withoutRow(two, '2').rows, '1', { column: 'pieces', pieces: 2 })).toBeNull()
  })

  it('"Copy row" keeps the garment: a piece still left, else one of the row’s own; only the last piece asks for another item', () => {
    const item = delivered('a')
    const left = withCopy(draftOf([sold('1', item, { note: 'x', photos: [photo('p')], amount: 500 }), free('9', 'Zip')]), '1', '2')
    expect(left.rows.map((row) => [row.key, row.item?.kind, row.pieces, row.photos.length, row.amount])).toEqual([['1', 'SOLD', 1, 1, 500], ['2', 'SOLD', 1, 0, null], ['9', 'FREE', 1, 0, null]])
    expect(withCopy(draftOf([sold('1', item, { pieces: 2 })]), '1', '2').rows.map((row) => [row.key, row.item?.kind, row.pieces])).toEqual([['1', 'SOLD', 1], ['2', 'SOLD', 1]])
    expect(withCopy(draftOf([sold('1', delivered('z', { canReturn: 1 }))]), '1', '2').rows[1]).toMatchObject({ key: '2', item: null, reason: 'DEFECT' })
    expect(withCopy(draftOf([free('1', 'Zip', { photos: [photo('p')], amount: 500 })]), '1', '2').rows[1]).toMatchObject({ key: '2', item: { kind: 'FREE', words: 'Zip' }, photos: [], amount: 500 })
  })
})

describe('s4 N29 — Add from orders…', () => {
  const items = [delivered('a'), delivered('b', { size: '54', canReturn: 0 }), delivered('c', { description: 'Rain trousers', order: { id: 'o14', label: { en: 'Your order 14', it: 'Il vostro ordine 14' } } })]

  it('groups by order, finds by words, says which row holds an item and which has nothing left', () => {
    const groups = orderGroupsOf(items, [sold('1', items[0]!)], '')
    expect(groups.map((group) => [group.label?.en, group.items.map((entry) => [entry.item.key, entry.takenBy, entry.free])])).toEqual([
      ['Your order 13', [['a', 1, true], ['b', null, false]]],
      ['Your order 14', [['c', null, true]]],
    ])
    expect(orderGroupsOf(items, [], 'rain 14').flatMap((group) => group.items.map((entry) => entry.item.key))).toEqual(['c'])
  })

  it('adds the ticked ones of many orders at once, with all their pieces that no row has yet', () => {
    let next = 0
    const added = withItems(draftOf([sold('1', items[0]!)]), items, () => `m${++next}`)
    expect(added.rows.map((row) => [row.key, row.item?.kind === 'SOLD' ? row.item.item.key : null, row.pieces])).toEqual([['1', 'a', 1], ['m1', 'a', 1], ['m2', 'c', 2]])
  })

  it('opened from an order: the picker opens by itself only on that order’s delivered items; nothing delivered, the window opens alone', () => {
    // The order has delivered items: the picker opens, its search the order's name (it finds them: rain trousers of order 14).
    const seeded = seededPickOf(items, 'o14')
    expect(seeded).toEqual({ label: { en: 'Your order 14', it: 'Il vostro ordine 14' } })
    expect(orderGroupsOf(items, [], seeded!.label!.en).flatMap((group) => group.items.map((entry) => entry.item.key))).toEqual(['c'])
    // Nothing of the order delivered (golden th6): no picker over the window, its first row waits for the person's own words.
    expect(seededPickOf(items, 'o99')).toBeNull()
    expect(seededPickOf([], 'o13')).toBeNull()
    // The read failed: the picker opens with an empty search, to say so and read again.
    expect(seededPickOf(null, 'o13')).toEqual({ label: null })
  })

  it('a draft opened again takes the pieces left now; an item no longer offered keeps its words', () => {
    const draft = draftOf([sold('1', delivered('a'), { pieces: 2 }), sold('2', delivered('gone'))])
    const now = refreshed(draft, [delivered('a', { canReturn: 1 })])
    expect(rowNeeds(now.rows[0]!, REASONS)).toEqual([{ column: 'pieces', refusal: { key: 'refused.most', params: { count: 1 } } }])
    expect(now.rows[1]).toEqual(draft.rows[1])
  })
})

describe('s4 N29 — Send', () => {
  it('waits in words: no row, what a row lacks, the office’s customer', () => {
    expect(sendHeld('portal', BLANK_DRAFT, REASONS)).toEqual({ key: 'needs.row' })
    expect(sendHeld('portal', draftOf([{ ...blankRow('1'), reason: 'DEFECT' }, free('2', 'Zip')]), REASONS)).toEqual({ key: 'needs.rows', params: { count: 2, rows: '1, 2' } })
    expect(rowNeeds({ ...blankRow('1'), reason: 'DEFECT' }, REASONS).map((need) => need.column)).toEqual(['item', 'pieces'])
    expect(rowNeeds(free('2', 'Zip'), REASONS).map((need) => need.column)).toEqual(['note'])
    expect(sendHeld('portal', draftOf([free('2', 'Zip', { note: 'It is gone' })]), REASONS)).toBeNull()
    expect(sendHeld('office', draftOf([sold('1', delivered('a'))]), REASONS)).toEqual({ key: 'needs.customer' })
  })

  it('sends a sold row by its line and a free row by its words, in the draft’s order, each with its wish', () => {
    const draft = draftOf([sold('1', delivered('a'), { wish: 'REPLACE' }), sold('2', delivered('b', { invoiceLineId: null })), free('3', 'Zip pull', { note: ' gone ', wish: 'NOTICE_ONLY', amount: 900 })], { yourRef: ' BA-08 ', message: '' })
    const body = createBodyOf('portal', draft, null)
    expect(body).toEqual({
      lines: [
        { kind: 'SOLD', invoiceLineId: 'a', quantity: 1, reasonCode: 'DEFECT', reasonNote: null, wish: 'REPLACE' },
        { kind: 'SOLD', salesOrderLineId: 'so-b', size: '52', quantity: 1, reasonCode: 'DEFECT', reasonNote: null, wish: null },
        { kind: 'FREE', description: 'Zip pull', quantity: 1, reasonCode: 'OTHER', reasonNote: 'gone', wish: 'NOTICE_ONLY' },
      ],
      customerRef: 'BA-08',
      note: null,
    })
    expect(JSON.stringify(body)).not.toContain('900')
    expect(createBodyOf('office', { ...draft, customer: { id: 'c1', name: 'Brand Alpha' } }, 'co1')).toMatchObject({ companyId: 'co1', partyId: 'c1', customerRef: 'BA-08', internalNote: null })
  })

  const portsOf = (over: Partial<SendPorts> = {}) => {
    const kept: ReturnDraft[] = []
    const ports: SendPorts = {
      door: 'portal',
      companyId: null,
      create: vi.fn(async () => ({ id: 'r9', number: '#9', lineIds: ['l1', 'l2'] })),
      amount: vi.fn(async () => undefined),
      file: vi.fn(async () => undefined),
      keep: async (draft) => void kept.push(draft),
      mint: () => 'key-1',
      ...over,
    }
    return { ports, kept }
  }
  const full = draftOf([sold('1', delivered('a'), { amount: 48_000, photos: [photo('p1'), photo('p2')] }), free('2', 'Zip', { note: 'gone', photos: [photo('p3')] })], { files: [photo('f1')] })

  it('makes the case, then the amount and the photos of each row in their order; all arrived: nothing failed', async () => {
    const { ports } = portsOf()
    const result = await sendDraft(full, ports)
    expect(result.failed).toEqual([])
    expect(result.sent).toMatchObject({ id: 'r9', number: '#9', lineOf: { '1': 'l1', '2': 'l2' }, amounts: ['1'], files: ['f1', 'p1', 'p2', 'p3'] })
    expect(vi.mocked(ports.file).mock.calls.map(([, lineId, file]) => [lineId, file.id])).toEqual([[null, 'f1'], ['l1', 'p1'], ['l1', 'p2'], ['l2', 'p3']])
  })

  it('a photo that fails is named, the rest goes on; pressed again only that one is sent, and no second case is made', async () => {
    const broken = vi.fn<SendPorts['file']>(async (_case, _line, file) => {
      if (file.id === 'p2' && broken.mock.calls.length < 5) throw new Error('offline')
    })
    const { ports, kept } = portsOf({ file: broken })
    const first = await sendDraft(full, ports)
    expect(first.failed.map((entry) => (entry.step.kind === 'file' ? entry.step.file.id : 'amount'))).toEqual(['p2'])
    expect(stepsAfter(kept.at(-1)!).map((step) => (step.kind === 'file' ? step.file.id : 'amount'))).toEqual(['p2'])
    const second = await sendDraft(kept.at(-1)!, ports)
    expect(second.failed).toEqual([])
    expect(ports.create).toHaveBeenCalledTimes(1)
    expect(ports.amount).toHaveBeenCalledTimes(1)
  })

  it('no answer: the draft stands still, and Send sends the same body with the same key, never a second case', async () => {
    const create = vi.fn<SendPorts['create']>(async () => {
      throw networkError(new Error('lost'))
    })
    const { ports, kept } = portsOf({ create, mint: vi.fn(() => `key-${vi.mocked(create).mock.calls.length + 1}`) })
    await expect(sendDraft(full, ports)).rejects.toThrow()
    expect(unanswered(kept.at(-1)!)).toBe(true)
    expect(draftStands(kept.at(-1)!)).toBe(true)
    // Even a draft that changed by some other way goes as it was sent the first time.
    create.mockResolvedValueOnce({ id: 'r9', number: '#9', lineIds: ['l1', 'l2'] })
    const result = await sendDraft({ ...kept.at(-1)!, message: 'More' }, ports)
    expect(create.mock.calls[1]).toEqual(create.mock.calls[0])
    expect(create.mock.calls.map(([, used]) => used)).toEqual(['key-1', 'key-1'])
    expect(result.draft.sendKey).toBeNull()
    expect(unanswered(result.draft)).toBe(false)
  })

  it('a refusal is an answer: the draft may change, and the next Send is a new one', async () => {
    let key = 0
    const create = vi.fn<SendPorts['create']>(async () => {
      throw new ApiError('invalid', 400, 'invalid', 'x')
    })
    const { ports, kept } = portsOf({ create, mint: () => `key-${++key}` })
    await expect(sendDraft(full, ports)).rejects.toThrow()
    expect(draftStands(kept.at(-1)!)).toBe(false)
    await expect(sendDraft({ ...kept.at(-1)!, message: 'More' }, ports)).rejects.toThrow()
    expect(create.mock.calls.map(([, used]) => used)).toEqual(['key-1', 'key-2'])
    expect(create.mock.calls[1]![0]).toMatchObject({ note: 'More' })
  })

  it('a first Send: any 4xx says that nothing was made; a 500 and a silence do not', () => {
    for (const status of [400, 401, 403, 404, 409, 422, 429]) expect(saysNotMade(refusalOf(status), false), String(status)).toBe(true)
    for (const error of [refusalOf(500), refusalOf(503), networkError(null), new ApiError('contract', 201, 'contract', 'x'), new Error('x')]) expect(saysNotMade(error, false)).toBe(false)
  })

  it('sent again after a silence: a sign-in, a right or a limit says nothing about the first one; only 400, 409 and 422 do', () => {
    for (const status of [400, 409, 422]) expect(saysNotMade(refusalOf(status), true), String(status)).toBe(true)
    for (const error of [refusalOf(401), refusalOf(403), refusalOf(404), refusalOf(429), refusalOf(500), refusalOf(503), networkError(null)]) expect(saysNotMade(error, true)).toBe(false)
  })

  it('500, then signed out, then signed in again: the same key goes every time, and one case comes', async () => {
    const create = vi.fn<SendPorts['create']>()
    create.mockRejectedValueOnce(refusalOf(500)).mockRejectedValueOnce(refusalOf(401)).mockResolvedValueOnce({ id: 'r9', number: '#9', lineIds: ['l1', 'l2'] })
    let key = 0
    const { ports, kept } = portsOf({ create, mint: () => `key-${++key}` })
    await expect(sendDraft(full, ports)).rejects.toThrow()
    expect(unanswered(kept.at(-1)!)).toBe(true)
    await expect(sendDraft(kept.at(-1)!, ports)).rejects.toThrow()
    expect(unanswered(kept.at(-1)!)).toBe(true)
    expect((await sendDraft(kept.at(-1)!, ports)).sent.id).toBe('r9')
    expect(create.mock.calls.map(([, used]) => used)).toEqual(['key-1', 'key-1', 'key-1'])
  })

  it('"Change the draft" drops the key: the next Send is a new one, with what was changed', async () => {
    const create = vi.fn<SendPorts['create']>()
    create.mockRejectedValueOnce(networkError(null)).mockResolvedValueOnce({ id: 'r9', number: '#9', lineIds: ['l1', 'l2'] })
    let key = 0
    const { ports, kept } = portsOf({ create, mint: () => `key-${++key}` })
    await expect(sendDraft(full, ports)).rejects.toThrow()
    const opened = reopened(kept.at(-1)!)
    expect(draftStands(opened)).toBe(false)
    await sendDraft({ ...opened, message: 'More' }, ports)
    expect(create.mock.calls.map(([body, used]) => [body.note, used])).toEqual([[null, 'key-1'], ['More', 'key-2']])
    // A case that is made is never opened again.
    const made: ReturnDraft = { ...full, sent: { id: 'r9', number: '#9', lineOf: {}, amounts: [], files: [] } }
    expect(reopened(made)).toBe(made)
  })

  it('marks the rows a refused create names', () => {
    const rows = [sold('1', delivered('a')), free('2', 'Zip')]
    expect([...refusedRows([{ path: 'body/lines/1/quantity' }, { path: 'body/lines/1/reasonCode' }, { path: 'body/customerRef' }], rows)]).toEqual([['2', 'pieces']])
  })
})

describe('s4 N29 — photos and the browser', () => {
  it('takes a phone’s HEIC without a type, refuses a PDF, 16 MB and the eleventh photo', () => {
    expect(photoTypeOf({ name: 'IMG_1.HEIC', type: '' })).toBe('image/heic')
    expect(photoTypeOf({ name: 'a.jpg', type: 'image/jpg' })).toBe('image/jpeg')
    expect(photoRefusal({ name: 'a.pdf', type: 'application/pdf', size: 10 }, 0)).toEqual({ key: 'refused.photoKind', params: { name: 'a.pdf' } })
    expect(photoRefusal({ name: 'a.png', type: 'image/png', size: 16 * 1024 * 1024 }, 0)).toEqual({ key: 'refused.photoBig', params: { name: 'a.png' } })
    expect(photoRefusal({ name: 'a.png', type: 'image/png', size: 10 }, 10)).toEqual({ key: 'refused.photosFull', params: { max: 10 } })
  })

  it('a photo this device cannot keep is named and not taken; the others are', async () => {
    const keeper = memoryDrafts()
    const full: DraftKeeper = { ...keeper, putBytes: (owner, id, bytes) => (id === 'p2' ? Promise.reject(new DOMException('full', 'QuotaExceededError')) : keeper.putBytes(owner, id, bytes)) }
    const stored = await keepPhotos(full, 'ann', [photo('p1'), photo('p2'), photo('p3')].map((file) => ({ file, bytes: new Blob([file.id]) })))
    expect(stored.kept.map(({ file }) => file.id)).toEqual(['p1', 'p3'])
    expect(stored.refused).toEqual([{ key: 'refused.photoNotKept', params: { name: photo('p2').name } }])
    for (const locale of ['en', 'it'] as const) expect(returnsWordsFor(locale, 'outside')('new.refused.photoNotKept', { name: 'a.jpg' })).toContain('a.jpg')
  })

  it('keeps one draft per person and door, and a discard takes its photos too', async () => {
    const keeper = memoryDrafts()
    const ann = draftOwner('portal', 'ann', null)
    await keeper.save(ann, draftOf([free('1', 'Zip')]))
    await keeper.putBytes(ann, 'p1', new Blob(['x']))
    expect((await keeper.load(draftOwner('portal', 'bob', null))).rows).toEqual([])
    expect(draftOwner('office', 'ann', 'co1')).not.toBe(draftOwner('office', 'ann', 'co2'))
    await keeper.clear(ann)
    expect((await keeper.load(ann)).rows).toEqual([])
    expect(await keeper.bytes(ann, 'p1')).toBeNull()
  })
})

describe('s4 N29 — the words', () => {
  it('every refusal the rules make has its sentence in both languages', () => {
    const source = readFileSync(new URL('./model.ts', import.meta.url), 'utf8')
    const keys = [...new Set([...source.matchAll(/no\('((?:needs|refused)\.\w+)'/g)].map((match) => match[1]!))]
    expect(keys.length).toBeGreaterThan(12)
    for (const locale of ['en', 'it'] as const) {
      const t = returnsWordsFor(locale, 'office')
      for (const key of keys) expect(t(`new.${key}`, { count: 2, rows: '1, 2', max: 10, name: 'a.pdf', row: 1 }), `${locale} ${key}`).not.toContain('new.')
    }
  })

  it('another customer takes the sold items and the amounts away, never the words', () => {
    const draft = draftOf([sold('1', delivered('a'), { amount: 500, note: 'Torn' }), free('2', 'Zip', { amount: 900 })], { customer: { id: 'c1', name: 'Brand Alpha' } })
    const other = withCustomer(draft, { id: 'c2', name: 'Brand Beta' })
    expect(other.rows.map((row) => [row.item, row.amount, row.note])).toEqual([[null, null, 'Torn'], [{ kind: 'FREE', words: 'Zip' }, null, '']])
    expect(withCustomer(draft, { id: 'c1', name: 'Brand Alpha' })).toBe(draft)
  })
})
