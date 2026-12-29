import { act, createElement, type ComponentType } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import type { PackActions, PackModel } from './pack-model'

/**
 * The driver's papers are printed whole or not at all: a declaration of conformity that could not be read is said, and never missing from the
 * pack without a word. The living page in a bare "DOM" (its view is a probe that keeps what the page hands it), made-up shipment and papers.
 */
const h = vi.hoisted(() => {
  const doc = { nodeType: 9, nodeName: '#document', activeElement: null, defaultView: null as unknown, addEventListener() {}, removeEventListener() {} }
  const win = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} }
  doc.defaultView = win
  Object.assign(globalThis, { window: win, document: doc, IS_REACT_ACT_ENVIRONMENT: true })
  return {
    container: () => ({ nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} }),
    /** What the server does not answer now. */
    fails: '' as string,
    model: null as unknown,
    actions: null as unknown,
    api: { get: (url: string) => (h.fails !== '' && new RegExp(h.fails).test(url) ? Promise.reject(new Error('no answer')) : Promise.resolve(h.answers(url))) },
    answers: (_url: string): unknown => null,
    session: { permissions: ['shipping.view', 'files.read'], company: { name: 'Demo S.r.l.' } },
  }
})
vi.mock('next/navigation', async (original) => ({ ...(await original<object>()), usePathname: () => '/w/DEMO/warehouse/shipments/s-1/pack' }))
vi.mock('../../../../lib/session/context', async (original) => ({ ...(await original<object>()), useOfficeApi: () => h.api, useOfficeSession: () => h.session }))
vi.mock('../files', async (original) => ({ ...(await original<object>()), presignedBytes: async () => new Uint8Array([1]) }))
vi.mock('./view/ShipmentPackView', async (original) => ({
  ...(await original<object>()),
  ShipmentPackView: (props: { model: unknown; actions?: unknown }) => {
    h.model = props.model
    h.actions = props.actions
    return null
  },
}))

const { DDT_LIVE, documents, labelled, PACKING_LISTS } = await import('../_demo/fixtures')
const { ShipmentPack } = await import('./ShipmentPack')
const { designScreen } = await import('./fixtures')
const { ShipmentPackView } = await vi.importActual<{ ShipmentPackView: ComponentType<{ model: PackModel; actions?: PackActions }> }>('./view/ShipmentPackView')

h.answers = (url) =>
  url.endsWith('/packing-lists') ? { packingLists: PACKING_LISTS } : url.endsWith('/documents') ? { documents: documents('attached') } : url.startsWith('/shipping/ddts/') && !url.endsWith('/pdf') ? { ddt: DDT_LIVE } : url === '/shipping/ddts' ? { ddts: [{ ...DDT_LIVE, status: 'LIVE' }] } : url.startsWith('/shipping/shipments/') ? { shipment: labelled('PACKED') } : {}

const drawn = (locale: (typeof LOCALES)[number] = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'shipments', 'warehouse-daily']) }, createElement(ShipmentPackView, { model: h.model as PackModel })))
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))))
let root: Root
const open = async () => {
  await act(async () => root.render(createElement(ShipmentPack, { shipmentId: 's-1' })))
  await settle()
  return h.model as PackModel
}
beforeEach(() => {
  h.fails = ''
  root = createRoot(h.container() as unknown as Element)
})
afterEach(() => act(async () => root.unmount()))

describe("the driver's papers", () => {
  it('all read: the declaration is among them, and Print works', async () => {
    const model = await open()
    expect(model.documents!.map((entry) => entry.kind)).toEqual(expect.arrayContaining(['DDT', 'PACKING_LIST', 'DECLARATION_OF_CONFORMITY', 'USER_INFORMATION']))
    expect(drawn()).toContain('Print the sheet and')
    expect(drawn()).not.toContain('Could not be read')
  })

  it.each([['the papers that travel', '/documents$'], ['the packing lists', '/packing-lists$'], ['the delivery notes', '/shipping/ddts$']])('%s not read: the page says it, offers to try again and has nothing to print', async (_what, url) => {
    h.fails = url
    const model = await open()
    expect(model.shipment.status).toBe('error')
    expect(drawn()).toContain('Try again')
    expect(drawn()).not.toContain('Print the sheet and')
    // Tried again, it answers: the whole pack.
    h.fails = ''
    await act(async () => (h.actions as PackActions).onRetry!())
    await settle()
    expect((h.model as PackModel).documents!.some((entry) => entry.kind === 'DECLARATION_OF_CONFORMITY')).toBe(true)
  })

  it("the declaration's own file not read: said by its name in both languages, Print waits until it is read or unticked", async () => {
    await open()
    const failed = designScreen.cases.find((entry) => entry.id === 'file-failed')!.model.page
    const paper = failed.documents!.find((entry) => failed.files[entry.key]?.problem)!
    expect(paper.kind).toBe('DECLARATION_OF_CONFORMITY')
    h.model = failed
    for (const locale of LOCALES) {
      expect(drawn(locale)).toMatch(locale === 'it' ? /Non è stato possibile leggere: .*Non si stampa niente/ : /Could not be read: .*Nothing is printed/)
      expect(drawn(locale)).toContain(paper.label)
    }
    const printButton = () => /<button[^>]*>(?:(?!<\/button>).)*Print the sheet and/s.exec(drawn())![0]
    expect(printButton()).toMatch(/disabled/)
    h.model = { ...failed, included: failed.included.filter((key) => key !== paper.key) }
    expect(drawn()).not.toContain('Nothing is printed')
    expect(printButton()).not.toMatch(/disabled/)
  })
})
