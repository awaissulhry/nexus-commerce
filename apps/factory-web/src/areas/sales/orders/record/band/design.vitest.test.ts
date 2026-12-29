import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../../../lib/i18n/provider'
import { LOCALES } from '../../../../../lib/i18n/locales'
import { CATALOGUE } from '../../../../../lib/i18n/messages'
import { ORDER_FLOW_NS } from '../flow-words'
import { SendDesignDoor } from '../view/overview/FlowParts'
import { bandTagsOf, designAnswersOf, designApprovedOf, designAskOpen, designDueOf, designStateOf, maySendDesign, readsDesignState, designAskBodyOf, designFilesOf, DESIGNS_IN_ONE } from './model'

/**
 * owb-of7 step 2 — "Send the design for approval" on the order (Overview's Where it is now + Changes › Customer's agreement): ONE
 * `POST /approvals-out` with the order id (kind ARTWORK, the order's picture as the mockup); the state shows as the band's Design tag
 * (waits / approved / change); drawn only for who may — owb-b8: the office designer on the order too (ask + orders.view.own). Written, not run.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const html = (node: ReactElement): string => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, node))

describe('owb-of7 step 2: the button calls approvals-out once with the order id', () => {
  it('ONE askApproval: kind ARTWORK, recordType SalesOrder, recordId the order, the picture as its file, sent; nothing while one runs', () => {
    const flow = read('./use-order-flow.ts')
    // owr-s1-f12b (pin moved): the body is the ONE builder (model designAskBodyOf), shared with the design desk; what it holds is pinned there.
    expect(flow).toContain('askApproval(api, { ...designAskBodyOf({ orderId, number, pictureFileId: look.fileIds[0]!, language: look.language, today: companyToday(),')
    // What the look showed is what goes: the drawing a designer handed over, read at the press, before the order's own picture.
    expect(flow).toContain("nextDesignOf(api, { type: 'SalesOrder', id: orderId }, own)")
    const model = read('./model.ts')
    // owr-s1-r5-3: the record type is the caller's (a Draft / Sent order's request), SalesOrder when none is given.
    expect(model).toContain("return { kind: 'ARTWORK', recordType: input.recordType ?? 'SalesOrder', recordId: input.orderId,")
    expect(model).toContain('fileIds: [...new Set([input.pictureFileId, ...(input.others ?? [])])], send: recipient !== null') // gh-s1-ask-links: an e-mail only to a known recipient
    expect(flow).toContain('if (!orderId || !look || design.busy || !mayDesign) return')
    expect(flow.match(/askApproval\(/g)?.length).toBe(1)
  })
  it('drawn only for who may (partners.approvals.ask + orders.manage, or the designer on the order): sales yes, the designer yes', () => {
    expect(maySendDesign(['orders.view', 'orders.manage', 'partners.approvals.ask', 'partners.approvals.view'])).toBe(true)
    // owb-b8 (the Owner's pick (b)): the office designer — ask + orders.view.own, never partners.approvals.view.
    expect(maySendDesign(['orders.view.own', 'partners.approvals.ask', 'files.read', 'threads.post'])).toBe(true)
    expect(maySendDesign(['orders.view.own', 'files.read', 'threads.post'])).toBe(false)
    expect(maySendDesign(['orders.view', 'partners.approvals.ask'])).toBe(false)
    expect(maySendDesign(['orders.manage', 'partners.approvals.view'])).toBe(false)
    // The state is read by who sees approvals, or by who may send the design (the designer's order-scoped read).
    expect(readsDesignState(['orders.view', 'partners.approvals.view'])).toBe(true)
    expect(readsDesignState(['orders.view.own', 'partners.approvals.ask'])).toBe(true)
    expect(readsDesignState(['orders.view.own', 'files.read'])).toBe(false)
    expect(read('./use-order-flow.ts')).toContain('const seesApprovals = readsDesignState(permissions)')
    expect(read('./use-order-flow.ts')).toContain('const mayDesign = maySendDesign(permissions)')
    const design = { state: null, may: true, held: null, busy: false, problem: null }
    expect(html(createElement(SendDesignDoor, { design }))).toContain('Send the design…')
    expect(html(createElement(SendDesignDoor, { design: { ...design, may: false } }))).toBe('')
    // The design goes from where it is looked at: under the picture on the Overview, on Files, and on Changes › Customer's agreement.
    for (const file of ['../view/overview/WhereCard.tsx', '../view/FilesTab.tsx']) expect(read(file)).toContain('<SendDesignDoor')
    // No design yet: said in words, never a grey button whose reason hides.
    const none = html(createElement(SendDesignDoor, { design: { ...design, held: 'design.noDesign' }, bare: true }))
    expect(none).toContain('No design yet: attach one to a line first.')
    expect(none).not.toContain('<button')
    // owr-s2-16b (pin moved; prototype rec.js:592): on the design face the door is the Customer's agreement head's own button.
    expect(read('../changes/view/AgreementSection.tsx')).toContain('<SendDesignDoor key="send-design" design={flow.design} onSend={actions?.flow?.onSendDesign} bare />')
    expect(html(createElement(SendDesignDoor, { design, bare: true }))).not.toContain('fw-flow-design')
    expect(html(createElement(SendDesignDoor, { design, bare: true }))).toContain('Send the design…')
  })
  it('an order of several designs is asked with all of them, its picture first, each once; a line that was taken out brings none', () => {
    const order = { pictureFileId: 'f-pic', lines: [{ artwork: [{ fileId: 'f-1' }] }, { artwork: [{ fileId: 'f-pic' }, { fileId: 'f-2' }] }, { takenOut: true, artwork: [{ fileId: 'f-old' }] }, {}] }
    expect(designFilesOf(order)).toEqual(['f-pic', 'f-1', 'f-2'])
    expect(designFilesOf({ ...order, pictureFileId: null })).toEqual(['f-1', 'f-pic', 'f-2'])
    expect([designFilesOf({ lines: [{}] }), designFilesOf(null)]).toEqual([[], []])
    // Of a drawing with versions only the newest: an older one can not go to the customer any more.
    expect(designFilesOf({ lines: [{ artwork: [{ fileId: 'v2', current: true }, { fileId: 'v1', current: false }, { fileId: 'back', current: true }] }] })).toEqual(['v2', 'back'])
    // A page that was cut out of the approved drawing goes with that drawing: beside a new one it would be the old design again.
    expect(designFilesOf({ pictureFileId: 'new', lines: [{ artwork: [{ fileId: 'page-1', cutPage: true }] }, { artwork: [{ fileId: 'by-hand', cutPage: false }] }] })).toEqual(['new', 'by-hand'])
    // All of them: what one question cannot hold is counted, never dropped here in silence.
    expect(designFilesOf({ lines: Array.from({ length: DESIGNS_IN_ONE + 3 }, (_, place) => ({ artwork: [{ fileId: `f-${place}` }] })) })).toHaveLength(DESIGNS_IN_ONE + 3)
    expect(designAskBodyOf({ orderId: 'o-1', number: 'SO-1', pictureFileId: 'f-pic', others: ['f-1', 'f-2'], language: 'en', today: '2026-12-08', question: (n) => n }).fileIds).toEqual(['f-pic', 'f-1', 'f-2'])
  })
  it('the state is the latest ARTWORK / PROOF request — the band\'s Design tag', () => {
    expect(designStateOf([{ kind: 'ARTWORK', status: 'APPROVED', createdAt: '2026-11-01T00:00:00Z' }, { kind: 'PROOF', status: 'OPEN', createdAt: '2026-11-20T00:00:00Z' }])).toBe('WAITS')
    expect(designStateOf([{ kind: 'ARTWORK', status: 'REFUSED', createdAt: '2026-11-01T00:00:00Z' }])).toBe('CHANGE')
    expect(designStateOf([{ kind: 'SAMPLE', status: 'OPEN', createdAt: '2026-11-01T00:00:00Z' }])).toBeNull()
    expect(designStateOf([{ kind: 'ARTWORK', status: 'WITHDRAWN', createdAt: '2026-11-01T00:00:00Z' }])).toBeNull()
    // Approved, and the order has another picture since: said, with "Ask again".
    expect(designStateOf([{ kind: 'ARTWORK', status: 'APPROVED', createdAt: '2026-11-01T00:00:00Z', pictureBefore: true }])).toBe('BEFORE')
    // The question is still open: the customer can not say yes to it any more, the office asks again, and the new one takes its place.
    const open = { kind: 'ARTWORK', status: 'OPEN', createdAt: '2026-11-02T00:00:00Z' }
    const before = { ...open, pictureBefore: true }
    expect([designStateOf([before]), designAskOpen([before]), designAskOpen([open]), designAskOpen([{ ...open, status: 'APPROVED' }]), designAskOpen([])]).toEqual(['BEFORE', true, true, false, false])
    expect(bandTagsOf({ life: 'CONFIRMED', design: 'BEFORE' })[0]).toMatchObject({ tone: 'warning', key: 'tag.DESIGN_BEFORE' })
    expect(read('../view/overview/FlowParts.tsx')).toContain("(design.state === 'BEFORE' || design.state === 'BACK') && !design.toOffice ? 'design.again'")
    expect(bandTagsOf({ life: 'CONFIRMED', design: 'WAITS' })[0]).toMatchObject({ kind: 'DESIGN', key: 'tag.DESIGN_WAITS' })
    expect(read('../view/OrderRecordView.tsx')).toContain('design: model.flow?.design.state ?? null')
    expect(designDueOf('2026-11-28')).toBe('2026-12-05T12:00:00.000Z')
  })
  it('their yes can be taken back, and that undone, while nothing newer took its place; a proof, a no or a newer question: nothing to take back', () => {
    const yes = { id: 'a-1', version: 3, kind: 'ARTWORK', status: 'APPROVED', createdAt: '2026-12-01T09:00:00Z', answer: { at: '2026-12-01T10:00:00Z', typedName: 'Made-up Buyer', via: 'PORTAL' }, reversed: null }
    const said = { requestId: 'a-1', version: 3, name: 'Made-up Buyer', at: '2026-12-01T10:00:00Z', ours: false, products: null, back: null }
    expect(designAnswersOf([yes])).toEqual([said])
    expect(designAnswersOf([{ ...yes, reversed: { at: '2026-12-02T09:00:00Z', byName: 'Made-up Person', reason: 'Made up' } }])).toEqual([{ ...said, back: { at: '2026-12-02T09:00:00Z', name: 'Made-up Person', reason: 'Made up' } }])
    // An older answer of the API names nobody and no reason.
    expect(designAnswersOf([{ ...yes, reversed: { at: '2026-12-02T09:00:00Z' } }])[0]?.back).toEqual({ at: '2026-12-02T09:00:00Z', name: null, reason: '' })
    for (const other of [{ kind: 'PROOF' }, { status: 'OPEN' }, { status: 'REFUSED' }, { status: 'APPROVED_WITH_CHANGES' }]) expect(designAnswersOf([{ ...yes, ...other }]), JSON.stringify(other)).toEqual([])
    expect(designAnswersOf([yes, { ...yes, id: 'a-2', status: 'OPEN', createdAt: '2026-12-03T09:00:00Z' }])).toEqual([])
    expect(designAnswersOf(null)).toEqual([])
  })

  it('a drawing for each product: each keeps its own yes, and one that was taken back leaves the design not approved whole', () => {
    const yes = (id: string, day: number, products: { line: number; name: string }[] | null, over = {}) => ({ id, version: 1, kind: 'ARTWORK', status: 'APPROVED', createdAt: `2026-12-0${day}T09:00:00Z`, answer: { at: `2026-12-0${day}T10:00:00Z`, typedName: 'Made-up Buyer', via: 'PORTAL' }, reversed: null, products, ...over })
    const [suit, jacket] = [[{ line: 10, name: 'Race suit' }], [{ line: 20, name: 'Jacket' }]]
    const both = [yes('old', 1, []), yes('suit', 2, suit), yes('jacket', 3, jacket)]
    expect(designAnswersOf(both).map(({ requestId, products }) => [requestId, products])).toEqual([['jacket', jacket], ['suit', suit]])
    expect(designStateOf(both)).toBe('APPROVED')
    expect(designStateOf([both[0]!, yes('suit', 2, suit, { reversed: { at: '2026-12-04T09:00:00Z' } }), both[2]!])).toBe('BACK')
    // The last one was about another product and was withdrawn: the yes before it stands all the same.
    expect(designAnswersOf([yes('suit', 2, null), yes('gone', 3, null, { status: 'WITHDRAWN' })]).map(({ requestId }) => requestId)).toEqual(['suit'])
  })

  it('an answer that the office took back is no yes: the page says so, asks again, and shows no "approved by"', () => {
    const back = { kind: 'ARTWORK', status: 'APPROVED', createdAt: '2026-11-01T00:00:00Z', answer: { at: '2026-11-02T00:00:00Z', typedName: 'Made-up Buyer' }, reversed: { at: '2026-11-03T00:00:00Z' } }
    expect([designStateOf([back]), designApprovedOf([back]), designAskOpen([back])]).toEqual(['BACK', null, false])
    expect([designStateOf([{ ...back, reversed: null }]), designApprovedOf([{ ...back, reversed: null }])?.name]).toEqual(['APPROVED', 'Made-up Buyer'])
    // A newer question or answer counts.
    expect(designStateOf([back, { kind: 'ARTWORK', status: 'OPEN', createdAt: '2026-11-04T00:00:00Z' }])).toBe('WAITS')
    expect(bandTagsOf({ life: 'CONFIRMED', design: 'BACK' })[0]).toMatchObject({ tone: 'warning', key: 'tag.DESIGN_BACK' })
  })
  it('every new word in English and Italian', () => {
    for (const locale of LOCALES) for (const key of ['design.send', 'design.look', 'design.busy', 'design.noPicture', 'design.waits', 'design.failed', 'design.question', 'design.state.WAITS', 'design.state.BEFORE', 'design.state.BACK', 'design.again', 'tag.DESIGN_BEFORE', 'tag.DESIGN_BACK', 'owr.make.state.BEFORE', 'owr.make.state.BACK', 'design.state.APPROVED', 'design.state.CHANGE']) expect(CATALOGUE[locale][ORDER_FLOW_NS]?.[key], `${locale} ${key}`).toBeTruthy()
  })
})
