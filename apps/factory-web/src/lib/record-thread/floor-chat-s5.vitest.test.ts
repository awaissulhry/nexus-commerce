import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { floorFaceKey } from '@nexus/factory-domain/threads/chat/floor-bridge'
import { OFFICE_CARDS, PORTAL_MESSAGES } from '../chat-panel/bridge/fixtures'
import { chatFloorApiOf } from '../chat-panel/api'
import { previewOf, type LastLine } from '../chat-panel/model'
import { CATALOGUE, createTranslator } from '../i18n/messages'
import { bridgePriceKey, portalMessageOf } from '../../portal/shell/thread-model'
import { attachmentSchema } from '../../record-panels/api'
import { audiencesOf, roomDraft, startDraft, type ComposerContext } from './composer/model'
import { Composer } from './composer/view/Composer'
import { PanelPlaceContext, type PanelPlace } from './head/panel-place'
import { MessageCard } from './card/view/MessageCard'
import type { CardMessage } from './card/model'
import { officeQuietLineOf } from './partner/quiet'
import { PartnerColumn } from './partner/view/PartnerColumn'
import { render, textOf } from './parts/testing'

/**
 * Session 5 of the Owner round 2026-12-17 (N23 N24) — what the floor's chats look like in the thread: the office reads the floor person's
 * real name and "shown as", the kind of a floor post, a paper that waits with its button; the box of a room writes to the floor only; the
 * customer reads the shown name and "A file waits for the office.", never the paper's name.
 */
const KEY = OFFICE_CARDS.find((card) => card.floorKind === 'UPDATE')?.authorFaceKey ?? ''
const still = () => undefined
const PLACE = { door: 'office', title: 'x', sub: null, picture: null, onBack: still, onClose: still, onInfo: null, onFind: null, onPerson: still, openHref: null, narrow: false, bridge: { mine: true, names: new Map([[KEY, { name: 'Tilde Demo', shownName: 'Team leader · Molding' }]]) } } as unknown as PanelPlace
const inBridge = (node: Parameters<typeof render>[0], place: PanelPlace = PLACE) => render(createElement(PanelPlaceContext.Provider, { value: place }, node))
const cardHtml = (message: CardMessage, onShowFile: (() => void) | null = still) => inBridge(createElement(MessageCard, { message, context: { partyName: 'Brand Beta', canReadFiles: true, canReply: false }, ...(onShowFile ? { actions: { onShowFile } } : {}) }))
const cardOf = (index: number) => OFFICE_CARDS[index]!

describe('the office’s door', () => {
  it('a floor post: the real name, what the customer sees, its kind; no profile button', () => {
    const html = cardHtml(cardOf(2))
    const text = textOf(html)
    expect(text).toContain('Tilde Demo')
    expect(text).toContain('shown as “Team leader · Molding”')
    expect(text).toContain('Update')
    expect(html).not.toContain('Open the profile of')
    expect(textOf(cardHtml(cardOf(3)))).toContain('Question')
  })
  it('the same when the server hides the worker (a live read: no name, only the face key)', () => {
    const text = textOf(cardHtml({ ...cardOf(2), author: null, authorHidden: true }))
    expect(text).toContain('Tilde Demo')
    expect(text).toContain('shown as “Team leader · Molding”')
  })
  it('a paper that waits: said, with the button that lets it out — to the brand, to the floor', () => {
    expect(textOf(cardHtml(cardOf(5)))).toContain('Show to the brand')
    expect(textOf(cardHtml(cardOf(4)))).toContain('Show to the floor')
    expect(textOf(cardHtml(cardOf(5), null))).not.toContain('Show to the brand')
  })
  it('the button is the server\'s word on each file (the owner and Sales: `mayShow`): without it the paper still says that it waits, with no button', () => {
    for (const index of [4, 5]) {
      const card = cardOf(index)
      const text = textOf(cardHtml({ ...card, files: card.files.map((file) => ({ ...file, mayShow: undefined })) }))
      expect(text).not.toMatch(/Show to the (brand|floor)/)
      if (index === 5) expect(text).toContain('does not see this paper yet')
    }
  })
  it('as Sales: the read of the thread carries both marks to the card, and both buttons press the chat\'s own route, with the file\'s version', async () => {
    const attachment = { id: 'f1', kind: 'ATTACHMENT', originalName: 'mould-check.pdf', contentType: 'application/pdf', sizeBytes: 10, status: 'AVAILABLE' }
    expect(attachmentSchema.parse({ ...attachment, waitsForOffice: true, mayShow: true })).toMatchObject({ waitsForOffice: true, mayShow: true })
    expect(attachmentSchema.parse({ ...attachment, waitsForOffice: true })).not.toHaveProperty('mayShow', true)
    const asked: unknown[] = []
    const client = { post: async (path: string, request: { body: unknown }) => void asked.push([path, request.body]) } as unknown as Parameters<typeof chatFloorApiOf>[0]
    await chatFloorApiOf(client).showFile('g1', 'f1', 'brand', 3)
    await chatFloorApiOf(client).showFile('g1', 'f2', 'floor', 1)
    expect(asked).toEqual([
      ['/chat/bridges/g1/files/f1/show', { to: 'brand', version: 3 }],
      ['/chat/bridges/g1/files/f2/show', { to: 'floor', version: 1 }],
    ])
  })
  // Next round PR-11 (the Owner's answer D2 = A): who may Show may Hide — the way back, on a paper Show let through.
  it('a paper Show let through: "Hide from the brand" · "Hide from the floor" by the server\'s word (`mayHide`), pressing its own route with the file\'s version', async () => {
    const card = cardOf(5)
    const shown = (mayHide: 'brand' | 'floor' | undefined) => ({ ...card, files: card.files.map((file) => ({ ...file, waits: undefined, mayShow: undefined, mayHide })) })
    const hideHtml = (message: CardMessage, withDoor = true) => inBridge(createElement(MessageCard, { message, context: { partyName: 'Brand Beta', canReadFiles: true, canReply: false }, ...(withDoor ? { actions: { onHideFile: still } } : {}) }))
    expect(textOf(hideHtml(shown('brand')))).toContain('Hide from the brand')
    expect(textOf(hideHtml(shown('floor')))).toContain('Hide from the floor')
    expect(textOf(hideHtml(shown(undefined)))).not.toMatch(/Hide from the (brand|floor)/)
    expect(textOf(hideHtml(shown('brand'), false))).not.toContain('Hide from the brand')
    const attachment = { id: 'f1', kind: 'ATTACHMENT', originalName: 'mould-check.pdf', contentType: 'application/pdf', sizeBytes: 10, status: 'AVAILABLE' }
    expect(attachmentSchema.parse({ ...attachment, mayHide: 'floor' })).toMatchObject({ mayHide: 'floor' })
    expect(attachmentSchema.parse({ ...attachment, mayHide: 'nobody' })).not.toHaveProperty('mayHide', 'nobody')
    const asked: unknown[] = []
    const client = { post: async (path: string, request: { body: unknown }) => void asked.push([path, request.body]) } as unknown as Parameters<typeof chatFloorApiOf>[0]
    await chatFloorApiOf(client).hideFile('g1', 'f1', 'brand', 4)
    expect(asked).toEqual([['/chat/bridges/g1/files/f1/hide', { from: 'brand', version: 4 }]])
  })
  it('a floor person added is named by the name the customer reads', () => {
    const card = createTranslator('en', CATALOGUE.en['record-thread-card'] ?? {})
    expect(officeQuietLineOf({ key: 'quiet.personAdded', args: { shownName: 'Team leader · Molding' }, count: 1, who: 'Sam Sales', whom: null } as never, card)).toBe('Sam Sales added Team leader · Molding')
  })
})

describe('the box', () => {
  const context = (recordType: string): ComposerContext => ({ recordType, recordId: 'x', recordLabel: 'Team Tilde', party: null, can: { post: true, email: false, manage: false, price: true }, people: [] })
  const box = (recordType: string, place: PanelPlace = PLACE) =>
    inBridge(createElement(Composer, { context: context(recordType), draft: startDraft(context(recordType)), onDraft: still, onSend: still }), place)
  it('a room of the floor: the floor is its only reader, no amount, the draft itself untouched', () => {
    expect(audiencesOf(context('TeamRoom'), ['note'])).toEqual(['floor'])
    const draft = startDraft(context('TeamRoom'))
    expect(draft.forFloor).toBe(false)
    expect(roomDraft(context('TeamRoom'), draft).forFloor).toBe(true)
    expect(roomDraft(context('SalesOrder'), draft)).toBe(draft)
    const html = box('TeamRoom', { ...PLACE, bridge: undefined } as unknown as PanelPlace)
    expect(html).toContain('placeholder="Write to the floor. No prices."')
    expect(textOf(html)).not.toContain('Office only')
  })
  const shared = { ...context('ChatGroup'), party: { name: 'Brand Beta' }, portal: true }
  const roomy = { ...PLACE, bridge: { ...PLACE.bridge, roomy: true } } as unknown as PanelPlace
  it('a chat with the floor says who reads it (picture office-bridge); a narrow panel keeps the short words, never cut', () => {
    const boxIn = (place: PanelPlace) => inBridge(createElement(Composer, { context: shared, draft: startDraft(shared, { chat: true }), onDraft: still, onSend: still }), place)
    expect(boxIn(roomy)).toContain('placeholder="Write to the customer and the floor…"')
    expect(boxIn(PLACE)).not.toContain('placeholder="Write to the customer and the floor…"')
    expect(textOf(boxIn(PLACE))).toContain('Brand Beta and the floor') // the tab says both
  })
  it('closed: "Open again" for who opened it, also without the right to manage; nobody else', () => {
    const closed = { ...shared, closed: { by: null, at: null } }
    const boxIn = (mine: boolean) => textOf(inBridge(createElement(Composer, { context: closed, draft: startDraft(shared, { chat: true }), onDraft: still, onSend: still, onReopen: still }), { ...PLACE, bridge: { ...PLACE.bridge, mine } } as unknown as PanelPlace))
    expect(boxIn(true)).toContain('This chat is closed.')
    expect(boxIn(true)).toContain('Open again')
    expect(boxIn(false)).not.toContain('Open again')
  })
})

describe('the customer’s door', () => {
  const portal = render(createElement(PartnerColumn, { model: { kind: 'record', state: 'ready', title: 'x', recordName: 'x', companyName: 'Officina Demo', messages: PORTAL_MESSAGES, composer: null } }))
  it('the shown name alone, the kind, the file that waits without its name', () => {
    const text = textOf(portal)
    expect(text).toContain('Team leader · Molding')
    expect(text).not.toContain('Tilde')
    expect(text).toContain('Update')
    expect(text).toContain('Question')
    expect(text).toContain('A file waits for the office.')
    expect(text).not.toContain('mould-check')
  })
  it('the read keeps both facts; words that look like a price say where prices go', () => {
    const read = { id: 'm1', side: 'company', channel: 'portal', authorName: 'Team leader · Molding', mine: false, body: '', attachments: [], at: '2027-01-12T10:00:00.000Z', authorFaceKey: floorFaceKey('a1'), floorKind: 'QUESTION', fileWaits: true }
    expect(portalMessageOf(read as never, {} as never)).toMatchObject({ floorKind: 'QUESTION', fileWaits: true })
    expect(bridgePriceKey(['refusal/BRIDGE_PRICE'])).toBe('thread.bridge.price')
    expect(bridgePriceKey(['body'])).toBeNull()
  })
  it('the list: a paper without words that waits is said, only where a paper can wait', () => {
    const t = createTranslator('en', CATALOGUE.en['chat-panel'] ?? {})
    const last = { messageId: 'm1', at: '2027-01-12T10:00:00.000Z', author: { name: 'Team leader · Molding', you: false, hidden: false }, kind: 'TEXT', excerpt: null } as unknown as LastLine
    expect(previewOf(last, t, undefined, true)).toMatchObject({ icon: 'paperclip', text: 'A file waits for the office' })
    expect(previewOf(last, t).text).toBe('')
  })
})
