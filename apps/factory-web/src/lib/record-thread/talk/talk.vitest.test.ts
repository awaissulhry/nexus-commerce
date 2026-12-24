import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { applyNewest, EMPTY_SERVER } from '../../../areas/_shared/record-thread/state'
import { dockedThread } from '../fixtures'
import { PartnerColumn, type PartnerColumnModel } from '../partner/view/PartnerColumn'
import { render, textOf } from '../parts/testing'
import { RecordThread, type RecordThreadActions } from '../RecordThread'
import { nowOrderSchema, talkBeforeSchema, type TalkTarget } from './model'
import { NowOrderLine, TalkBeforeLine } from './view/Talk'

/**
 * The talk before the order, in both doors: the order's chat has one line on top that opens it; the sent order's chat stays to read, with the order's
 * door in the place of the box.
 */
const TALK = { type: 'PortalOrderRequest', id: 'rq-1' }
const NOW = { type: 'SalesOrder', id: 'so-1', number: 'SO-12' }
const open = (_talk: TalkTarget) => undefined
const actions = {} as RecordThreadActions
const message = { id: 'm1', author: { name: 'Bianca Buyer', mine: true }, body: 'Made-up: and in April?', at: '2026-12-24T08:00:00.000Z', channel: 'portal' } as unknown as PartnerColumnModel['messages'][number]
const theirs = (over: Partial<PartnerColumnModel>): PartnerColumnModel => ({ kind: 'record', state: 'ready', title: 'Messages', recordName: 'Your order 12', companyName: 'Seed Factory A', messages: [message], composer: { value: '', busy: false, held: null, said: null } as unknown as PartnerColumnModel['composer'], ...over })
const portal = (over: Partial<PartnerColumnModel>, locale: 'en' | 'it' = 'en') => render(createElement(PartnerColumn, { model: theirs(over), actions: { onTalk: open, onReply: () => undefined } }), locale)

describe('the talk before the order', () => {
  it('one line that opens it, in both languages; no line without a talk, and none where no chat can open', () => {
    const line = (locale: 'en' | 'it', over: { before?: typeof TALK | undefined; onOpen?: typeof open | null } = {}) => render(createElement(TalkBeforeLine, { before: TALK, onOpen: open, ...over }), locale)
    expect(textOf(line('en'))).toBe('The talk before this order')
    expect(textOf(line('it'))).toBe('La chat prima di questo ordine')
    expect(line('en')).toMatch(/<button type="button"/)
    expect([line('en', { before: undefined }), line('en', { onOpen: null })]).toEqual(['', ''])
  })

  it('in the sent order’s chat: which order it is now, and its door; who may not open that order reads that it is one, with no number and no door', () => {
    const line = (now: { type: string; id: string | null; number: string | null }, locale: 'en' | 'it' = 'en') => render(createElement(NowOrderLine, { now, onOpen: open }), locale)
    expect(textOf(line(NOW))).toBe('This is order SO-12 now. Open the order’s chat')
    expect(textOf(line(NOW, 'it'))).toBe('Ora è l’ordine SO-12. Chat dell’ordine')
    // Words typed there and not sent are not lost with the box: they stand on the line, and go along.
    const typed = render(createElement(NowOrderLine, { now: NOW, unsent: 'Made-up: we can do April', onOpen: open }))
    expect(textOf(typed)).toBe('This is order SO-12 now. Not sent yet: “Made-up: we can do April”. It goes along. Open the order’s chat')
    expect(textOf(render(createElement(NowOrderLine, { now: NOW, files: 2, onOpen: open })))).toBe('This is order SO-12 now. Its files do not go along: add them there again. Open the order’s chat')
    const held = line({ type: 'SalesOrder', id: null, number: null })
    expect([textOf(held), held.includes('<button')]).toEqual(['This is an order now.', false])
  })

  it('the office: the line stands under the head; in the sent order’s chat the box is gone, and with it every way to write', () => {
    const draw = (talk: { line: ReturnType<typeof createElement>; instead: ReturnType<typeof createElement> | null }) => render(createElement(RecordThread, { model: dockedThread().thread, actions, slots: { head: createElement('p', null, 'HEAD'), talk } }))
    const order = draw({ line: createElement(TalkBeforeLine, { before: TALK, onOpen: open }), instead: null })
    expect(order.indexOf('The talk before this order')).toBeGreaterThan(order.indexOf('HEAD'))
    expect(order.indexOf('The talk before this order')).toBeLessThan(order.indexOf('fw-rt-feed'))
    expect(order).toContain('<textarea')
    const sent = draw({ line: createElement(TalkBeforeLine, { before: undefined, onOpen: open }), instead: createElement(NowOrderLine, { now: NOW, onOpen: open }) })
    expect(textOf(sent)).toContain('This is order SO-12 now.')
    expect(sent).not.toContain('<textarea')
  })

  it('the customer: the same two lines; what they wrote stays to read', () => {
    expect(textOf(portal({ before: TALK }))).toContain('The talk before this order')
    expect(portal({ before: TALK })).toContain('<textarea')
    const old = portal({ nowOrder: { ...NOW, number: '#12' } }, 'it')
    expect(textOf(old)).toContain('Ora è l’ordine #12.')
    expect(textOf(old)).toContain('Made-up: and in April?')
    expect(old).not.toContain('<textarea')
    expect(textOf(portal({ nowOrder: NOW, composer: { value: 'Made-up: half a word', busy: false, held: null, said: null } as unknown as PartnerColumnModel['composer'] }))).toContain('Not sent yet: “Made-up: half a word”.')
    expect(textOf(portal({}))).not.toMatch(/talk before|is order/)
  })

  it('an answer this page does not know draws nothing; the newest page says both, an older one takes neither away', () => {
    expect([talkBeforeSchema.parse(TALK), talkBeforeSchema.parse({ type: 1 }), talkBeforeSchema.parse(undefined)]).toEqual([TALK, undefined, undefined])
    expect([nowOrderSchema.parse(NOW), nowOrderSchema.parse('x')]).toEqual([NOW, undefined])
    const page = { thread: null, messages: [], nextCursor: null }
    expect(applyNewest(EMPTY_SERVER, { ...page, before: TALK })).toMatchObject({ before: TALK })
    expect(applyNewest(EMPTY_SERVER, { ...page, now: NOW })).toMatchObject({ now: NOW })
    expect(applyNewest(EMPTY_SERVER, page)).not.toHaveProperty('now')
  })
})
