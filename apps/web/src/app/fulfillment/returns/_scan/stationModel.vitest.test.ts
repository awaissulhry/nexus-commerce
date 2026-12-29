import { describe, expect, it } from 'vitest'
import type { FindAnswer, GradeEffect, ReturnPiece, ReturnRow, StationView } from '@nexus/shared/returns'
import { BURST_MS, checkBody, doneWords, enterMayDo, goodsLine, joinUnit, missing, NO_RUN, noPhotoYet, NOTHING_GIVEN, oneGrade, paysNow, pieceOf, placesFor, readKey, readNext, readScan, splitUnit, unitsOf, type Given, type KeyRun } from './stationModel'

const eur = (cents: number) => ({ cents, currency: 'EUR' })
const piece = (id: string, over: Partial<ReturnPiece> = {}): ReturnPiece => ({ id, productId: `p-${id}`, name: 'Test Jacket', size: 'M', colour: 'Black', sku: `TEST-${id}`, ean: '4000000000017', image: null, quantity: 1, paid: eur(10_000), grade: null, place: null, odd: null, note: null, photos: [], ...over })
const row = (over: Partial<ReturnRow> = {}): ReturnRow => ({ id: 'r1', number: 'RMA-1', channel: 'SHOPIFY', channelName: 'Shopify', market: null, country: 'IT', city: null, buyer: 'Test Buyer', order: { id: 'o1', number: '1' }, askedAt: '2027-01-01T00:00:00Z', ships: 'US', pieces: [piece('a')], count: 1, reason: { id: 'small', words: 'Too small' }, says: null, step: 'check', goods: { code: 'here', words: 'Here', sub: null, tone: 'warning' }, money: { code: 'open', words: 'Not paid back', sub: null, tone: 'neutral' }, paid: eur(10_000), back: null, toPay: eur(10_000), clock: null, verb: null, wants: null, loseEur: null, ...over })
const effect = (grade: GradeEffect['grade'], place: GradeEffect['place'], offPercent: number, cents: number): GradeEffect => ({ grade, place, offPercent, photoNeeded: false, toPay: eur(cents), happens: [{ icon: 'stock', words: `goods ${place}`, sub: '' }, { icon: 'money', words: 'money', sub: '' }], done: `Done, pay €${cents / 100}` })
const view = (over: Partial<StationView> = {}): StationView => ({ row: row(), waits: 1, teamNotes: [], grades: [effect('NEW', 'SELLABLE', 0, 10_000), effect('LIKE_NEW', 'SELLABLE', 0, 10_000), effect('GOOD', 'SECOND_QUALITY', 20, 8_000), effect('DAMAGED', 'REFURBISH', 50, 5_000), effect('UNUSABLE', 'SCRAP', 50, 5_000)], odd: { happens: [], done: 'Set aside, open Seller Central' }, pay: { mode: 'NOW', picked: false, held: null, words: '' }, note: { mode: 'SEND', picked: false, held: null, language: 'Italian', text: null, words: '' }, stock: 3, held: null, swap: null, ...over })
const given = (over: Partial<Given>): Given => ({ ...NOTHING_GIVEN, ...over })

describe('the keys: a grade, or the start of a number', () => {
  /** Presses keys at these moments; what was graded and what went into the field. */
  const keys = (list: Array<[string, number]>) => {
    let run: KeyRun = NO_RUN
    const out: string[] = []
    for (const [key, at] of list) { const means = readKey(key, at, run); run = means.run; if (means.do === 'grade') out.push(`grade ${means.grade}`); if (means.do === 'type') out.push(`type ${means.text}`); if (run.asks) out.push(`then ${readNext(at + 200, run)}, fast ${readNext(at + 5, run)}`) }
    return out
  }
  it('1 to 5 are the grades, one after the other when a person thinks again', () => {
    expect(keys([['2', 1_000]])).toEqual(['grade LIKE_NEW'])
    expect(keys([['2', 1_000], ['3', 1_600]])).toEqual(['grade LIKE_NEW', 'grade GOOD'])
    expect(keys([['7', 1_000], ['x', 1_300]])).toEqual([])
  })
  it('🔴 a scanner’s number that starts with 4 stays whole', () => {
    // The first key looks like a grade; the second comes too fast for a person: both go into the field, the rest types itself.
    expect(keys([['4', 1_000], ['0', 1_000 + BURST_MS - 40]])).toEqual(['grade DAMAGED', 'type 40'])
  })
  it('🔴 a scan right after a grade keeps the grade out of the number', () => {
    expect(keys([['2', 1_000], ['2', 1_400], ['0', 1_405]])).toEqual(['grade LIKE_NEW', 'grade LIKE_NEW', 'type 20'])
  })
  it('🔴 a scan of the next parcel right after a grade is that parcel’s number, whole', () => {
    // "2", then a scanner with "RMA…": the key after R is fast, so the 2 stays a grade.
    expect(keys([['2', 1_000], ['R', 1_300]])).toEqual(['grade LIKE_NEW', 'then 2, fast null'])
  })
  it('a number typed by hand is taken back out of the grades', () => {
    expect(keys([['1', 1_000], ['4', 1_300], ['3', 1_600], ['7', 1_900]])).toEqual(['grade NEW', 'grade DAMAGED', 'grade GOOD', 'then 143, fast null'])
    expect(keys([['3', 1_000], ['-', 4_000]])).toEqual(['grade GOOD'])
  })
})

describe('what a scan means', () => {
  const answer = (over: Partial<FindAnswer>): FindAnswer => ({ code: 'x', returns: [], orders: [], product: null, words: '', ...over })
  const product = { id: 'p9', name: 'Test Jacket', size: 'L', colour: 'Black', sku: 'TEST-L', image: null }
  it('the bar code or the SKU of the piece says: the right item', () => {
    const pieces = [piece('a', { ean: '0400000000001' }), piece('b', { ean: null })]
    expect([pieceOf('400000000001', pieces)?.id, pieceOf(' test-b ', pieces)?.id, pieceOf(']C1TEST-a', pieces)?.id, pieceOf('999', pieces)]).toEqual(['a', 'b', 'a', null])
  })
  it('🔴 another product of ours on an open parcel is the wrong item, and never opens another return', () => {
    expect(readScan(answer({ product, returns: [row({ id: 'r2' })] }), row())).toMatchObject({ kind: 'other', odd: 'OTHER_SIZE' })
    expect(readScan(answer({ product: { ...product, name: 'Test Boots' } }), row())).toMatchObject({ kind: 'other', odd: 'OTHER_PRODUCT' })
  })
  it('one return opens; several, or only an order, are a choice; a finished one says so', () => {
    expect(readScan(answer({ returns: [row({ id: 'r2' }), row({ id: 'r3', step: 'done' })] }), null)).toMatchObject({ kind: 'open', row: { id: 'r2' } })
    expect(readScan(answer({ returns: [row({ id: 'r2' }), row({ id: 'r3' })] }), null).kind).toBe('choose')
    expect(readScan(answer({ orders: [{ id: 'o', number: '1', channel: 'EBAY', channelName: 'eBay', buyer: null, city: null, image: null, words: '', held: null }] }), null).kind).toBe('choose')
    expect(readScan(answer({ returns: [row({ step: 'done' })] }), null).kind).toBe('finished')
    expect(readScan(answer({}), null).kind).toBe('unknown')
  })
  it('a product alone does not say whose parcel it is while other orders fit too', () => {
    const order = { id: 'o', number: '1', channel: 'EBAY', channelName: 'eBay', buyer: null, city: null, image: null, words: '', held: null }
    expect(readScan(answer({ product, returns: [row({ id: 'r2' })], orders: [order] }), null).kind).toBe('choose')
    expect(readScan(answer({ product, returns: [row({ id: 'r2' })] }), null).kind).toBe('open')
  })
})

describe('Done', () => {
  const units = unitsOf(row().pieces)
  const like = { a: given({ grade: 'LIKE_NEW' }) }
  it('🔴 pays only after "Yes, pay it", with the amount of the button; nothing picked = no money', () => {
    expect(checkBody(units, like, view(), null, false)).toEqual({ pieces: [{ itemId: 'a', pieces: 1, grade: 'LIKE_NEW', place: 'SELLABLE', note: null, checks: [] }], offPercent: 0 })
    expect(checkBody(units, like, view(), 'later', false)).not.toHaveProperty('pay')
    expect(checkBody(units, { a: given({ grade: 'GOOD' }) }, view(), 'yes', true)).toMatchObject({ pay: 'NOW', expect: 8_000, offPercent: 20, sendNote: true })
  })
  it('🔴 Enter pays only where Rules picked it before', () => {
    const list = [like.a]
    expect(enterMayDo(view(), list, 'yes')).toBe(false)
    expect(enterMayDo(view(), list, 'later')).toBe(true)
    expect(enterMayDo(view({ pay: { mode: 'NOW', picked: true, held: null, words: '' } }), list, 'yes')).toBe(true)
  })
  it('🔴 no money for a wrong item, for two grades, on a channel where a person pays, or when something holds it', () => {
    const v = view()
    expect(paysNow(v, [given({ odd: 'NOT_OURS' })], 'yes')).toBeNull()
    expect(paysNow(v, [given({ grade: 'NEW' }), given({ grade: 'DAMAGED' })], 'yes')).toBeNull()
    expect(paysNow(view({ pay: { ...v.pay, mode: 'THERE' } }), [like.a], 'yes')).toBeNull()
    expect(paysNow(view({ pay: { ...v.pay, held: 'No right' } }), [like.a], 'yes')).toBeNull()
    expect(paysNow(view({ grades: [effect('LIKE_NEW', 'SELLABLE', 0, 0)] }), [like.a], 'yes')).toBeNull()
  })
  it('says on the button what it does', () => {
    expect([doneWords(view(), [like.a], 'yes'), doneWords(view(), [like.a], null), doneWords(view(), [undefined], null)]).toEqual(['Done, pay €100', 'Done, pay later', 'Done'])
    const there = view({ pay: { mode: 'THERE', picked: false, held: null, words: '' } })
    expect([doneWords(there, [given({ odd: 'NOT_OURS' })], 'yes'), doneWords(there, [given({ odd: 'NOT_OURS' })], 'later')]).toEqual(['Set aside, open Seller Central', 'Set aside'])
  })
  it('two pieces of one line can get two grades', () => {
    const two = unitsOf([piece('a', { quantity: 2 })])
    const split = splitUnit(two, 'a')
    expect(split.map((u) => u.key)).toEqual(['a#1', 'a#2'])
    expect(joinUnit(split, 'a')).toEqual(two)
    const body = checkBody(split, { 'a#1': given({ grade: 'NEW' }), 'a#2': given({ grade: 'DAMAGED', note: ' torn ' }) }, view(), 'yes', false)
    expect(body.pieces.map((p) => [p.itemId, p.pieces, p.grade, p.place, p.note])).toEqual([['a', 1, 'NEW', 'SELLABLE', null], ['a', 1, 'DAMAGED', 'REFURBISH', 'torn']])
    expect([body.pay, body.offPercent, oneGrade([given({ grade: 'NEW' }), given({ grade: 'DAMAGED' })])]).toEqual([undefined, undefined, null])
  })
  it('a wrong item goes without a grade, with what was scanned; a thrown away one needs its reason', () => {
    expect(checkBody(units, { a: given({ odd: 'OTHER_SIZE', found: { id: 'p9', name: 'x', image: null } }) }, view(), 'yes', false).pieces[0]).toEqual({ itemId: 'a', pieces: 1, odd: 'OTHER_SIZE', foundProductId: 'p9', note: null, checks: [] })
    expect(missing(given({ grade: 'UNUSABLE' }), view().grades)).toBe('Write why it is thrown away.')
    expect(checkBody(units, { a: given({ grade: 'UNUSABLE', why: ' burnt ' }) }, view(), null, false).pieces[0]).toMatchObject({ place: 'SCRAP', scrapReason: 'burnt' })
    expect([missing(undefined, view().grades), missing(like.a, view().grades)]).toEqual(['Pick a grade first: press 1 to 5.', null])
  })
  it('🔴 damaged goods are never offered the stock that is sold, and another place changes the words', () => {
    expect([placesFor('GOOD').includes('SELLABLE'), placesFor('DAMAGED').includes('SELLABLE'), placesFor('UNUSABLE').includes('SELLABLE')]).toEqual([true, false, false])
    expect(goodsLine(view(), given({ grade: 'NEW', place: 'QUARANTINE' }), true)?.words).toBe('Goes to set aside, decide later')
    expect(goodsLine(view(), given({ grade: 'NEW', place: 'REFURBISH' }), true)?.words).toBe('goods REFURBISH')
  })
})

describe('a worn piece without a photo', () => {
  const needs = { grades: [effect('NEW', 'SELLABLE', 0, 10_000), { ...effect('DAMAGED', 'REFURBISH', 50, 5_000), photoNeeded: true }] }
  const units = splitUnit(unitsOf([piece('a', { quantity: 2 })]), 'a')
  const [first, second] = units.map((u) => u.key)
  it('🔴 it is asked for when one of the pieces is worn, and not when a photo is there or nothing is worn', () => {
    expect(noPhotoYet(units, { [first]: given({ grade: 'NEW' }), [second]: given({ grade: 'DAMAGED' }) }, needs, { a: [] })).toBe(true)
    expect(noPhotoYet(units, { [first]: given({ grade: 'NEW' }), [second]: given({ grade: 'DAMAGED' }) }, needs, { a: ['https://photo.example.test/1.jpg'] })).toBe(false)
    expect(noPhotoYet(units, { [first]: given({ grade: 'NEW' }), [second]: given({ grade: 'NEW' }) }, needs, {})).toBe(false)
    expect(noPhotoYet(units, { [first]: given({ odd: 'NOTHING' }) }, needs, {})).toBe(false)
  })
})
