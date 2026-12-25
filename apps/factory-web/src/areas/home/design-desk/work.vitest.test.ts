import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../lib/i18n/provider'
import { messagesFor } from '../../../lib/i18n/messages'
import type { DeskRead } from './api'
import { DESK_NS, DesignDeskView, type DesignDeskModel } from './view/DesignDeskView'
import { designProblemOf, DESIGN_MAX_BYTES, deskWayOf, deskWorkOf, deskYesOf, stillToDraw } from './work'

/** The designer's day, pure and as it is drawn. Every name is made up. */
type Asked = DeskRead['asked'][number]
type Approval = DeskRead['approvals'][number]
const asked = (id: string, over: Partial<Asked> = {}): Asked => ({ kind: 'ORDER', id, number: `SEED-${id}`, subject: `Seed ${id}`, party: { code: 'SEED', name: 'Seed Moto' }, why: 'GIVEN', since: '2026-12-20T09:00:00Z', picture: null, pieces: 2, send: null, toOffice: true, ...over })
const approval = (id: string, orderId: string, over: Partial<Approval> = {}): Approval => ({ record: 'ORDER', approvalId: id, orderId, number: `SEED-${orderId}`, subject: `Seed ${orderId}`, kind: 'ARTWORK', sentAt: '2026-12-21T10:00:00Z', state: 'OPEN', party: { code: 'SEED', name: 'Seed Moto' }, pieces: 2, toOffice: true, ...over })
const desk = (over: Partial<DeskRead>): DeskRead => ({ asked: [], approvals: [], codes: [], floor: [], ...over })
const model = (value: DeskRead, over: Partial<DesignDeskModel> = {}): DesignDeskModel => ({ prefix: '/w/demo', companyId: 'company-1', read: { status: 'ready', value }, pictures: null, mayPlace: true, mayAnswer: true, answer: null, taking: null, problem: null, place: null, maySend: true, ...over })
const html = (node: ReactElement, locale: 'en' | 'it' = 'en'): string => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, [DESK_NS, 'files-cell', 'orders', 'stock']) }, node)).replace(/<!-- -->/g, '')
const draw = (value: DeskRead, over: Partial<DesignDeskModel> = {}, locale: 'en' | 'it' = 'en') => html(createElement(DesignDeskView, { model: model(value, over) }), locale)

describe('what is still to draw', () => {
  it('an order leaves while its design waits or is approved; help asked after that brings it back; being on it alone does not', () => {
    const row = asked('a')
    expect(stillToDraw(row, undefined)).toBe(true)
    expect(stillToDraw({ ...row, waits: { passId: 'p', version: 1 } }, undefined)).toBe(false)
    expect(stillToDraw(row, { sentAt: '2026-12-21T10:00:00Z' })).toBe(false)
    expect(stillToDraw({ ...row, since: '2026-12-22T08:00:00Z' }, { sentAt: '2026-12-21T10:00:00Z' })).toBe(true)
    expect(stillToDraw({ ...row, approvedAt: '2026-12-21T10:00:00Z' }, undefined)).toBe(false)
    expect(stillToDraw({ ...row, why: 'HELP_ASKED', approvedAt: '2026-12-19T10:00:00Z' }, undefined)).toBe(true)
    expect(stillToDraw({ ...row, why: 'CONFIRMED', since: '2026-12-22T08:00:00Z', approvedAt: '2026-12-19T10:00:00Z' }, undefined)).toBe(false)
  })

  it('a word of the customer that is passed on after their yes is work again, with the words, and no longer ready; one from before is not', () => {
    const row = asked('a', { approvedAt: '2026-12-22T10:00:00Z', passed: { by: 'Sam Seed', at: '2026-12-22T11:00:00Z', words: 'The number on the back too.' } })
    const yes = { record: 'ORDER' as const, approvalId: 'y-a', orderId: 'a', number: 'SEED-a', subject: 'Seed a', party: { code: 'SEED', name: 'Seed Moto' }, at: '2026-12-22T10:00:00Z', code: null }
    const read = desk({ asked: [row], done: [yes] } as never)
    expect(deskWorkOf(read)).toMatchObject([{ id: 'a', back: { from: 'CUSTOMER', at: '2026-12-22T11:00:00Z' }, passed: { words: 'The number on the back too.' } }])
    expect(deskYesOf(read).done).toEqual([])
    expect(draw(read)).toContain('The number on the back too.')
    const before = desk({ asked: [{ ...row, passed: { ...row.passed!, at: '2026-12-22T09:00:00Z' } }], done: [yes] } as never)
    expect(deskWorkOf(before)).toEqual([])
    expect(deskYesOf(before).done).toHaveLength(1)
    // The customer looks at the next one already: it is on its way, once.
    expect(deskWorkOf({ ...read, approvals: [approval('q-9', 'a', { sentAt: '2026-12-22T12:00:00Z' })] })).toEqual([])
  })

  it('what came back stands first, the oldest first: the customer\u2019s change, and a design the office did not send; one order is one card', () => {
    const read = desk({
      asked: [asked('new'), asked('changed'), asked('kept', { sentBack: { by: 'Sam Seed', at: '2026-12-22T07:00:00Z', words: 'The logo is cut.' } })],
      approvals: [approval('q-1', 'changed', { state: 'REFUSED', answeredAt: '2026-12-22T08:40:00Z', change: 'White, not grey.' })],
    })
    expect(deskWorkOf(read).map((card) => [card.id, card.back?.from ?? null])).toEqual([['kept', 'OFFICE'], ['changed', 'CUSTOMER'], ['new', null]])
    // The office looks at the new one already: the customer\u2019s change is no card to draw any more.
const waits = { passId: 'p-1', version: 1 }
    expect(deskWorkOf({ ...read, asked: read.asked.map((row) => (row.id === 'changed' ? { ...row, waits } : row)), approvals: [{ ...read.approvals[0]!, waits }] }).map((card) => card.id)).toEqual(['kept', 'new'])
  })
})

describe('on the way to a yes, and the yes', () => {
  it('the office\u2019s look first, then the customer\u2019s, the oldest first; an order once', () => {
    const read = desk({
      asked: [asked('o', { waits: { passId: 'p-1', version: 3, since: '2026-12-22T09:30:00Z' } })],
      approvals: [approval('q-2', 'late', { sentAt: '2026-12-21T10:00:00Z' }), approval('q-1', 'early', { sentAt: '2026-12-20T10:00:00Z' }), approval('q-3', 'done', { state: 'REFUSED' })],
    })
    expect(deskWayOf(read).map((row) => [row.id, row.who, row.waits])).toEqual([['o', 'OFFICE', { passId: 'p-1', version: 3 }], ['early', 'CUSTOMER', null], ['late', 'CUSTOMER', null]])
    const page = draw(read)
    expect(page).toContain('The office looks')
    expect(page).toContain('The customer looks')
    expect(page.match(/Take it back/g)).toHaveLength(1)
  })

  it('a yes whose drawing is on no paper is not plain "Ready": it says so, and what is asked', () => {
    const yes = { record: 'ORDER' as const, approvalId: 'y-a', orderId: 'a', number: 'SEED-a', subject: 'Seed a', party: { code: 'SEED', name: 'Seed Moto' }, at: '2026-12-22T10:00:00Z', code: null }
    expect(draw(desk({ done: [{ ...yes, notOnPaper: true }] }))).toContain('Ready · not on paper yet')
    expect(draw(desk({ done: [{ ...yes, notOnPaper: true }] }))).toContain('Choose the pages…')
    expect(draw(desk({ done: [{ ...yes, notOnPaper: true }] }), {}, 'it')).toContain('Pronto · non ancora sulla carta')
    expect(draw(desk({ done: [yes] }))).not.toContain('not on paper')
    // All chosen: ready, and until the print they can be chosen again.
    const chosen = draw(desk({ done: [{ ...yes, notOnPaper: false, pages: true }] }))
    expect([chosen.includes('Choose the pages…'), chosen.includes('not on paper'), draw(desk({ done: [yes] })).includes('Choose the pages…')]).toEqual([true, false, false])
  })

  it('a design that was changed since waits for the office’s new question, never for the customer', () => {
    const read = desk({ approvals: [approval('q-1', 'waits', { sentAt: '2026-12-20T10:00:00Z' }), approval('q-2', 'changed', { sentAt: '2026-12-21T10:00:00Z', changed: true })] })
    expect(deskWayOf(read).map((row) => [row.id, row.who])).toEqual([['changed', 'AGAIN'], ['waits', 'CUSTOMER']])
    expect([draw(read).includes('Changed since: the office asks again'), draw(read, {}, 'it').includes('l’ufficio chiede di nuovo')]).toEqual([true, true])
  })

  it('a yes of the week with what is left; the scan codes of the others under it, each order once', () => {
    const yes = (orderId: string, code: { placed: number; pages: number } | null) => ({ record: 'ORDER' as const, approvalId: `y-${orderId}`, orderId, number: `SEED-${orderId}`, subject: `Seed ${orderId}`, party: { code: 'SEED', name: 'Seed Moto' }, at: '2026-12-21T10:00:00Z', code })
    const read = desk({ done: [yes('a', { placed: 0, pages: 2 }), yes('b', { placed: 2, pages: 2 }), yes('c', null)], codes: [{ orderId: 'a', number: 'SEED-a', subject: null, placed: 0, pages: 2 }, { orderId: 'z', number: 'SEED-z', subject: null, placed: 1, pages: 2 }] })
    expect(deskYesOf(read).codes.map((row) => row.orderId)).toEqual(['z'])
    const page = draw(read)
    expect(page).toContain('place the scan code')
    expect(page.match(/Place it…/g)).toHaveLength(2)
    expect(page.match(/Ready/g)).toHaveLength(2)
    expect(page).toContain('Other orders before the print')
    // An older answer without the list: only the codes.
    expect(deskYesOf(desk({ codes: null }))).toEqual({ done: [], codes: [] })
  })
})

describe('a job is done on its card', () => {
  const work = asked('a', { givenBy: 'Sam Seed', passed: { by: 'Sam Seed', at: '2026-12-22T08:00:00Z', words: 'Blue as on photo 2.' }, files: [{ id: 'f-1', name: 'photo-1.jpg', contentType: 'image/jpeg', sizeBytes: 2_000_000 }, { id: 'f-2', name: 'lion.ai', contentType: 'application/postscript', sizeBytes: 40_000 }], fileCount: 14 })

  it('who gave it, the customer\u2019s word the office passed on, the files with their size, all of them saved with one press', () => {
    const page = draw(desk({ asked: [work] }))
    expect(page).toContain('given by Sam Seed, ')
    expect(page).toContain('<b>Sam Seed passed on:</b> Blue as on photo 2.')
    expect(page).toContain('aria-label="Look at photo-1.jpg"')
    expect(page).toContain('2 MB')
    expect(page).toContain('40 kB')
    expect(page).toContain('Download all 2')
    expect(page).toContain('12 more files')
    expect(page).toContain('Drop the design here')
    expect(draw(desk({ asked: [asked('b')] }))).toContain('No file yet. Ask the office in the chat.')
    expect(draw(desk({ asked: [work] }), {}, 'it')).toContain('Sam Seed ti passa:')
  })

  it('a design that came back says from whom and why', () => {
    const back = draw(desk({ asked: [{ ...work, sentBack: { by: 'Sam Seed', at: '2026-12-22T09:00:00Z', words: 'The logo is cut.' } }] }))
    expect(back).toContain('Not sent')
    expect(back).toContain('<b>Sam Seed says:</b> The logo is cut.')
    const change = draw(desk({ approvals: [approval('q-1', 'a', { state: 'REFUSED', change: 'White, not grey.', passed: { by: 'Sam Seed', at: '2026-12-22T08:40:00Z', words: 'White, not grey.' } })] }))
    expect(change).toContain('Change it')
    // The words once: as the office passed them on.
    expect(change.match(/White, not grey\./g)).toHaveLength(1)
  })

  it('a send on its way holds its button; a refusal is said on the card; the design stays', () => {
    const file = new File(['x'], 'lion-2.pdf', { type: 'application/pdf' })
    const going = draw(desk({ asked: [work] }), { drafts: { 'ORDER:a': { file, words: 'The lion is 28 cm.', busy: true, problem: null } } })
    expect(going).toContain('Sending…')
    expect(going).toContain('value="The lion is 28 cm."')
    const failed = draw(desk({ asked: [work] }), { drafts: { 'ORDER:a': { file, words: '', busy: false, problem: 'It did not go.' } } })
    expect(failed).toContain('role="alert"')
    expect(failed).toContain('lion-2.pdf')
    expect(failed).toContain('Send to the office')
  })

  it('a design is a PDF, a JPG or a PNG of 25 MB at most', () => {
    expect(designProblemOf({ name: 'a.pdf', type: 'application/pdf', size: 5 })).toBeNull()
    expect(designProblemOf({ name: 'a.PNG', type: '', size: 5 })).toBeNull()
    expect(designProblemOf({ name: 'a.ai', type: 'application/postscript', size: 5 })).toBe('type')
    expect(designProblemOf({ name: 'a.jpg', type: 'image/jpeg', size: 0 })).toBe('empty')
    expect(designProblemOf({ name: 'a.jpg', type: 'image/jpeg', size: DESIGN_MAX_BYTES + 1 })).toBe('big')
  })
})
