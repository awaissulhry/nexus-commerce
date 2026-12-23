import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { ReaderProvider } from '../../../lib/i18n/provider'
import type { CardMessage } from '../../../lib/record-thread/card/model'
import { cardActions, mayDelete, mayDeleteForAll, officeDeleteRight, portalDeleteRight } from '../../../lib/record-thread/card/model'
import { MessageCard } from '../../../lib/record-thread/card/view/MessageCard'
import type { PortalThreadMessage } from '../../../lib/record-thread/partner/model'
import { PartnerColumn } from '../../../lib/record-thread/partner/view/PartnerColumn'
import { render, textOf } from '../../../lib/record-thread/parts/testing'
import { partnerWaitingFrom } from '../../../portal/shell/api'
import { backInText, waitingMessageOf } from '../../../portal/shell/thread-model'
import { waitingSchema } from './api'
import { applyNewest, backInBox, EMPTY_SERVER, type Work } from './state'
import { ABOUT_KINDS } from '../../../lib/record-thread/composer/model'
import { draftOfTaken, waitingCard, waitingCardId, waitingFrom, waitingIdOf, withWaiting, type WaitingMessage } from './waiting'

/**
 * A message for the customer in its ten seconds, on the page: it stands at the end of the chat with "Goes in 7 s · Undo", for its writer alone; the server
 * sends it. Undo puts the words and files back into the box, and never mixes what was typed for the office since into what the customer gets unasked.
 */

const read = (over: Partial<WaitingMessage> = {}) => ({ id: 'w1', state: 'WAITS' as const, body: 'The suits leave on Friday.', attachments: [], at: '2026-12-22T10:00:00.000Z', inMs: 7_000, problem: null, messageId: null, replyToMessageId: null, ...over })
const CONTEXT = { partyName: 'Seed Racing', canReadFiles: true, canReply: true, now: 1_000 } as const
const cardFor = (item: WaitingMessage): CardMessage => waitingCard(item, { id: 'me', name: 'Sam Sales' }, { emails: new Map(), names: new Map(), me: 'me' })
const draw = (item: WaitingMessage, locale: 'en' | 'it' = 'en') => render(createElement(MessageCard, { message: cardFor(item), context: CONTEXT, actions: { onUndo: () => undefined, onRetry: () => undefined } }), locale)

describe('a message for the customer in its ten seconds', () => {
  it('the seconds are the server’s, counted from when the answer came', () => {
    const item = waitingFrom(waitingSchema.parse(read()), 1_000)
    expect(item.until).toBe(8_000)
    expect(waitingIdOf(waitingCardId('w1'))).toBe('w1')
    expect(waitingIdOf('0190f0e2-0000-7000-8000-000000000001')).toBeNull()
  })
  it('taken back on a page opened anew: what it answers or corrects and what it is about come back with the words', () => {
    const taken = (over: Partial<WaitingMessage> = {}) => ({ ...waitingFrom(waitingSchema.parse(read()), 1_000), state: 'UNDONE' as const, body: 'Made-up: on Monday', replyToMessageId: 'm1', ...over })
    const quote = { name: 'Bianca Buyer', tone: 1 as never, line: 'When does it leave?' }
    expect(draftOfTaken(taken({ about: { kind: 'SalesOrderLine', id: 'l1' } }), { at: '2026-12-22T09:00:00.000Z', who: 'Bianca Buyer', quote })).toMatchObject({
      mode: 'portal',
      body: 'Made-up: on Monday',
      link: { kind: 'reply', messageId: 'm1', who: 'Bianca Buyer', at: '2026-12-22T09:00:00.000Z', audience: 'shared', quote },
      about: { ref: { kind: 'SalesOrderLine', id: 'l1' }, customer: '' },
    })
    expect(draftOfTaken(taken({ replyToMessageId: null, correctsMessageId: 'm2' }), null).link).toMatchObject({ kind: 'correct', messageId: 'm2', way: 'portal' })
    const plain = draftOfTaken(taken({ replyToMessageId: null }), null)
    expect(plain).toEqual({ mode: 'portal', body: 'Made-up: on Monday', forFloor: false })
    // Only the part is known: the box says its kind.
    const box = readFileSync(new URL('../../../lib/record-thread/composer/view/Composer.tsx', import.meta.url), 'utf8')
    expect(box).toContain('t(`about.kind.${draft.about.ref.kind}`)')
    for (const locale of ['en', 'it']) expect(Object.keys((JSON.parse(readFileSync(new URL(`../../../../messages/${locale}/record-thread-composer.json`, import.meta.url), 'utf8')) as { 'about'?: { kind: object } }).about?.kind ?? {}).sort(), locale).toEqual([...ABOUT_KINDS].sort())
  })
  it('its bubble: mine, "Goes in 7 s · Undo", no ticks and no menu; one that is going says so; one that could not go says why and gives the words back', () => {
    const html = draw(waitingFrom(read(), 1_000))
    expect(textOf(html)).toContain('Goes in 7 s Undo')
    expect(html).toContain('aria-label="Take it back: it goes in 7 seconds"')
    expect(html).toContain('is-mine')
    expect(html).not.toContain('fw-rt-tk')
    expect(textOf(draw(waitingFrom(read(), 1_000), 'it'))).toContain('Parte tra 7 s Annulla')
    expect(cardActions(cardFor(waitingFrom(read(), 1_000)), { ...CONTEXT, canDelete: { all: 'any', me: true } })).toEqual([])
    expect(textOf(draw(waitingFrom(read({ state: 'GOING', inMs: 0 }), 1_000)))).toContain('Sending…')
    const failed = textOf(draw(waitingFrom(read({ state: 'FAILED', inMs: 0, problem: 'CLOSED' }), 1_000)))
    expect(failed).toContain('Not sent · the chat is closed. Your text is kept.')
    expect(failed).toContain('Back to the box')
    expect(failed).not.toContain('Retry')
  })
  it('every reason has its words in both languages', () => {
    for (const locale of ['en', 'it'] as const) for (const key of ['closed', 'noPortal', 'noParty', 'namesOther', 'noRight', 'files', 'failed']) expect(CATALOGUE[locale]['record-thread-card'][`reason.${key}`], `${locale} ${key}`).toBeTruthy()
  })
  it('the list: one that went or was taken back leaves; the newest page says them all', () => {
    const [one, two] = [waitingFrom(read(), 0), waitingFrom(read({ id: 'w2', at: '2026-12-22T10:00:03.000Z' }), 0)]
    expect(withWaiting([two], one).map((item) => item.id)).toEqual(['w1', 'w2'])
    expect(withWaiting([one, two], { ...one, state: 'SENT' }).map((item) => item.id)).toEqual(['w2'])
    expect(withWaiting([one], { ...one, state: 'UNDONE' })).toEqual([])
    expect(withWaiting([one], { ...one, state: 'FAILED', problem: 'FILES' })).toHaveLength(1)
    const page = { thread: null, messages: [], nextCursor: null }
    expect(applyNewest({ ...EMPTY_SERVER, status: 'ready', waiting: [one] }, page).waiting).toEqual([])
    expect(applyNewest(EMPTY_SERVER, { ...page, waiting: [two] }).waiting).toEqual([two])
  })
})

describe('taken back into the box', () => {
  const file = (key: string) => ({ key, name: `${key}.jpg`, sizeBytes: 1, contentType: 'image/jpeg', source: 'device' as const, phase: 'done' as const, fileId: `f-${key}`, audience: 'OFFICE' as const })
  const work = (over: Partial<Work> = {}): Work => ({ draft: { mode: 'portal', body: '', forFloor: false }, notes: [], files: [], to: [], cc: [], subject: '', outbox: [], ...over })
  const kept = { draft: { mode: 'portal' as const, body: 'The suits leave on Friday.', forFloor: false }, files: [file('a')] }
  it('the words, the files and whom it answered stand there again', () => {
    expect(backInBox(work(), kept)).toMatchObject({ draft: { mode: 'portal', body: 'The suits leave on Friday.' }, files: [{ key: 'a' }] })
    expect(backInBox(work(), kept).draft.crossed).toBeUndefined()
  })
  it('what was typed since stands after it; typed for the office or the floor, the box asks before the customer gets it', () => {
    expect(backInBox(work({ draft: { mode: 'portal', body: 'And the gloves?', forFloor: false } }), kept).draft).toMatchObject({ body: 'The suits leave on Friday.\nAnd the gloves?' })
    expect(backInBox(work({ draft: { mode: 'note', body: 'They owe us money.', forFloor: false } }), kept).draft).toMatchObject({ mode: 'portal', crossed: 'office' })
    expect(backInBox(work({ draft: { mode: 'note', body: 'Cut it.', forFloor: true } }), kept).draft.crossed).toBe('floor')
  })
  it('a file is never there twice', () => {
    expect(backInBox(work({ files: [file('a'), file('b')] }), kept).files.map((one) => one.key)).toEqual(['a', 'b'])
  })
})

describe('everybody deletes their own message for everyone', () => {
  it('the office and the portal: one’s own; the Owner any message; the buyer also "for me"', () => {
    for (const right of [officeDeleteRight(['threads.read']), portalDeleteRight(['portal.comment'])]) {
      expect(mayDelete(right, true)).toBe(true)
      expect(mayDeleteForAll(right, true)).toBe(true)
      expect(mayDelete(right, false)).toBe(false)
    }
    expect(mayDeleteForAll(officeDeleteRight(['threads.erased.read']), false)).toBe(true)
    expect(portalDeleteRight(['portal.chatGroups.manage'])).toEqual({ all: 'own', me: true })
  })
})

describe('the customer’s own message in its ten seconds', () => {
  const partner = (over: Partial<PortalThreadMessage> = {}, locale: 'en' | 'it' = 'en') =>
    render(createElement(ReaderProvider, { reader: 'outside' }, createElement(PartnerColumn, { model: { kind: 'record', state: 'ready', title: 'Messages', recordName: 'Your order 14', companyName: 'Seed Factory A', messages: [{ id: 'wait:w1', side: 'partner', channel: 'portal', author: { name: null, mine: true }, body: 'And please send rider 8 first.', at: '2026-12-22T10:00:00.000Z', ...over }], composer: { value: '', busy: false, held: null } }, actions: { onUndo: () => undefined, onDelete: () => undefined, onReply: () => undefined } })), locale)
  it('"Goes in 7 s · Undo" in the customer’s own words, no tick, no menu; not sent: why, and the way back into the box', () => {
    const html = partner({ unsent: { state: 'waiting', until: Date.now() + 6_900 } })
    expect(textOf(html)).toContain('Goes in 7 s Undo')
    expect(html).not.toContain('fw-rt-tk')
    expect(html).not.toContain('aria-haspopup="menu" aria-label="Actions')
    expect(textOf(partner({ unsent: { state: 'waiting', until: Date.now() + 6_900 } }, 'it'))).toContain('Parte tra 7 s Annullate')
    const failed = textOf(partner({ unsent: { state: 'failed', reason: 'reason.noRight' } }))
    expect(failed).toContain('Not sent · you may not write here any more. Your text is kept.')
    expect(failed).toContain('Back to the box')
    expect(partner()).toContain('fw-rt-tk')
  })
  it('its row: the words and files as they will be; taken back, they stand before what was typed since', () => {
    const item = partnerWaitingFrom({ id: 'w1', state: 'FAILED', body: 'Hello', attachments: [{ id: 'f', originalName: 'look.jpg', contentType: 'image/jpeg', sizeBytes: 2048 }], at: '2026-12-22T10:00:00.000Z', inMs: 0, problem: 'CLOSED', messageId: null, replyToMessageId: null }, 5)
    expect(waitingMessageOf(item, 'en')).toMatchObject({ id: 'wait:w1', author: { mine: true }, attachments: [{ id: 'f', name: 'look.jpg' }], unsent: { state: 'failed', reason: 'reason.closed' } })
    // The message it answers is the factory's or a colleague's, as that message is.
    const loaded = (side: 'COMPANY' | 'PARTNER') => [{ id: 'm1', side, channel: 'PORTAL', author: { name: 'Seed', mine: false }, body: 'Which size?', attachments: [], at: '2026-12-22T09:00:00.000Z' }]
    for (const [side, authorKind] of [['COMPANY', 'USER'], ['PARTNER', 'PARTY']] as const) expect(waitingMessageOf({ ...item, replyToMessageId: 'm1' }, 'en', loaded(side)).replyTo, side).toMatchObject({ id: 'm1', authorKind, excerpt: 'Which size?' })
    expect(backInText('Hello ', ' and more')).toBe('Hello\nand more')
    expect(backInText('Hello', '')).toBe('Hello')
  })
  it('the page: the box writes a message that waits; its files stay on the device until it went; the server is asked when its time is over', () => {
    const thread = readFileSync(new URL('../../../portal/shell/thread/PortalThread.tsx', import.meta.url), 'utf8')
    expect(thread).not.toMatch(/\bpostMessage\(/)
    expect(thread.match(/await writeMessage\(/g)).toHaveLength(2)
    expect(thread).toContain('useWaitingClock(waits, (waitId) => sendWaitingMessage(frame.api, waitId), waitMoved)')
    expect(thread).toContain('onUndo={(messageId) => void undo(messageId)}')
  })
})

describe('the wiring', () => {
  const hook = readFileSync(new URL('./use-record-thread.ts', import.meta.url), 'utf8')
  it('words and a voice message for the customer wait on the server; nothing of the box goes to the customer at once', () => {
    expect(hook).not.toContain('postPortalReplyKeyed')
    expect(hook.match(/await writeToCustomer\(api, key,/g)).toHaveLength(2)
    expect(hook).toContain("audience: 'OFFICE' })") // a voice message is the office's until it goes
    expect(hook).toContain('useWaitingClock(server.waiting ?? [], (id) => sendWaiting(api, id), waitingMoved)')
  })
})
