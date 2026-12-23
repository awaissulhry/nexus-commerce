import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Locale } from '../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { SAMPLE_SHIPMENT, sampleBoxes, withReceived } from '../lib/box-receipt/design-data'
import { signInHref } from '../portal/shell/model'
import { designScreen } from './fixtures'
import { BOX_NS, boxPath } from '../lib/box-receipt/model'
import { BoxPageView } from './view/BoxPageView'
import { boxHref, boxOf, endsDelivery, forgetScan, officeBoxData, portalBoxData, qrPortal, scanAct, scannedBoxHref, signInDoor } from './model'

const draw = (id: string, locale: Locale = 'en') =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(designScreen.view, { model: designScreen.cases.find((entry) => entry.id === id)!.model })))
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('/box/<code> (Design 2)', () => {
  it('says the box, the shipment, the pieces and the contents by order, product and size; one button', () => {
    const html = draw('open')
    const text = textOf(html)
    for (const words of ['Box 2 of 3', 'Shipment SH-48213, on the way', '12', 'pieces inside', 'PO-78', 'JKT-02 Racing jacket, Black', 'PO-81', 'GLV-07 Summer glove, White', 'Open the whole shipment']) expect(text, words).toContain(words)
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(text).not.toContain('Undo')
  })

  it('received: who and when, what is still to come, Undo', () => {
    const text = textOf(draw('received'))
    for (const words of ['Box 2 is here', '22 Dec, 14:05 by Lia Cliente', 'Box 3 is still to come.', 'Undo']) expect(text, words).toContain(words)
  })

  it('marked by the scan itself: the page says so, and Undo is right there; also on the last box', () => {
    expect(textOf(draw('by-scan'))).toContain('Marked now. Box 3 is still to come.')
    expect(textOf(draw('by-scan', 'it'))).toContain('Segnato ora.')
    for (const id of ['by-scan', 'last-own']) expect(textOf(draw(id)), id).toContain('Undo')
    expect(textOf(draw('received'))).not.toContain('Marked now')
    // Never said to be the scan's doing: a link opens this page too.
    for (const entry of designScreen.cases) expect(textOf(draw(entry.id)), entry.id).not.toMatch(/your scan/i)
  })

  it('nothing to press: a reader, a shipment that has not left (with why), the last box (the factory undoes it)', () => {
    for (const id of ['reader', 'not-left', 'last']) expect(draw(id), id).not.toContain('<button')
    expect(textOf(draw('not-left'))).toContain('has not left the factory yet')
    expect(textOf(draw('last'))).toContain('ask the factory')
    expect(textOf(draw('reader'))).toContain('not say that they are here')
  })

  it('the last box at our warehouse: the shipment arrived there', () => {
    expect(textOf(draw('at-our-warehouse'))).toContain('All 3 boxes are received. The shipment arrived at our warehouse.')
  })

  it('signed out with an older label: where the portal\'s address is, and no button that leads nowhere', () => {
    expect(textOf(draw('sign-in'))).toContain('it is in your invitation e-mail')
    expect(draw('sign-in').match(/<a /g)).toHaveLength(1)
    expect(draw('sign-in-both').match(/<a /g)).toHaveLength(2)
  })

  it('a wrong code: the one answer, in both languages', () => {
    expect(textOf(draw('not-found'))).toContain('No box with this code. Check the code on the label.')
    expect(textOf(draw('not-found', 'it'))).toContain('Nessun collo con questo codice.')
    // A customer may hold a box that has not left yet: the page says when a box opens, the same for every code.
    expect(textOf(draw('not-found-customer'))).toContain('No box with this code. Check the code on the label. A box opens here once it has left the factory.')
    expect(textOf(draw('not-found'))).not.toContain('left the factory')
  })

  it('the last box to come: one big button and why; the picture says that it is the order\'s', () => {
    const text = textOf(draw('last-to-come'))
    for (const words of ['This is the last box of the shipment.', 'It is here', 'Picture of the order']) expect(text, words).toContain(words)
    expect(textOf(draw('last-to-come', 'it'))).toContain('ultimo collo della spedizione.')
    expect(textOf(draw('open'))).not.toContain('the last box')
    // The office's page has no order of a customer to picture.
    expect(textOf(draw('at-our-warehouse'))).not.toContain('Picture of the order')
  })

  it('no catalogue key is drawn as itself', () => {
    for (const entry of designScreen.cases) for (const locale of ['en', 'it'] as const) expect(textOf(draw(entry.id, locale)), `${entry.id} ${locale}`).not.toMatch(/\b(?:page|held|state|notFound|signIn|unavailable)\.[a-zA-Z_]+/)
  })
})

describe('the scan that marks by itself', () => {
  const read = (boxes: ReturnType<typeof sampleBoxes>) => ({ number: 'SH-1', seq: 2, orderId: 'o1', boxes })
  const open = withReceived(sampleBoxes(), [1])
  const box2 = open.boxes.find((box) => box.seq === 2)!

  it('the QR, by a person who receives the goods: the box marks itself, by the scan\'s own way in', () => {
    expect(scanAct(portalBoxData('SH-1-2', read(open), 'C1', true))).toEqual({ kind: 'scan', parcelId: box2.parcelId })
  })

  it('the last box to come never marks itself, nor does the only one: it waits for the press', () => {
    const last = portalBoxData('SH-1-2', read(withReceived(sampleBoxes(), [1, 3])), 'C1', true)
    const only = portalBoxData('SH-1-2', read({ ...open, boxes: [box2], received: 0 }), 'C1', true)
    for (const data of [last, only]) expect([endsDelivery(data), scanAct(data)]).toEqual([true, null])
    expect(endsDelivery(portalBoxData('SH-1-2', read(open), 'C1', true))).toBe(false)
  })

  it('the address forgets the scan for good: the router hears it, so its next refresh does not write the scan back', () => {
    const order: unknown[] = []
    const later: (() => void)[] = []
    forgetScan({ history: { replaceState: (...call: unknown[]) => void order.push(call) }, setTimeout: (run) => later.push(run) }, 'SH-1-2')
    // On a fresh page the router listens only after this page's first effect: nothing is said before that.
    expect(order).toEqual([])
    later.forEach((run) => run())
    // A state that is not null would be the router's own ("__NA"): it would then keep the old address.
    expect(order).toEqual([[null, '', '/box/SH-1-2']])
    const page = readFileSync(fileURLToPath(new URL('./BoxPage.tsx', import.meta.url)), 'utf8')
    expect(page).toContain('forgetScan(window, data.code)')
    expect(page).not.toContain('replaceState')
  })

  it('nothing: a link without the label\'s mark, a box received already (never its Undo), a reader, a shipment that has not left, the office', () => {
    expect(scanAct(portalBoxData('SH-1-2', read(open), 'C1'))).toBeNull()
    expect(scanAct(portalBoxData('SH-1-2', read(withReceived(sampleBoxes(), [1, 2])), 'C1', true))).toBeNull()
    expect(scanAct(portalBoxData('SH-1-2', read({ ...open, may: { ...open.may, receive: false } }), 'C1', true))).toBeNull()
    expect(scanAct(portalBoxData('SH-1-2', read({ ...open, may: { ...open.may, held: 'NOT_LEFT' } }), 'C1', true))).toBeNull()
    expect(scanAct({ ...officeBoxData('SH-1-2', { number: 'SH-1', seq: 2, company: { id: 'c1', code: 'SCA', name: 'Seed A' }, alsoIn: [], boxes: open }), scanned: true })).toBeNull()
  })

  it('the label\'s mark goes through the sign-in, so the scan still counts after it', () => {
    const address = scannedBoxHref('SH/26-2', qrPortal('seed-a~SCA')!)
    expect(address).toBe('/box/SH%2F26-2?p=seed-a~SCA')
    expect(boxPath(address)).toBe(address)
  })
})

describe('where the page leads', () => {
  const boxes = sampleBoxes()

  it("the whole shipment: the portal order's Shipments tab, the office record's Carrier & tracking tab", () => {
    expect(portalBoxData('SH-1-2', { number: 'SH-1', seq: 2, orderId: 'o1', boxes }, 'SEED C1').shipmentHref).toBe(`/p/SEED%20C1/orders/o1?tab=shipments#shipment-${SAMPLE_SHIPMENT}`)
    const office = officeBoxData('SH-1-2', { number: 'SH-1', seq: 2, company: { id: 'c1', code: 'SCA', name: 'Seed A' }, alsoIn: [{ id: 'c2', code: 'SCB', name: 'Seed B' }], boxes })
    expect(office).toMatchObject({ company: 'SCA', shipmentHref: `/w/SCA/warehouse/shipments/${SAMPLE_SHIPMENT}?tab=carrier`, alsoIn: [{ name: 'Seed B', href: '/box/SH-1-2?company=c2' }] })
    expect(boxHref('SH/26-2')).toBe('/box/SH%2F26-2')
  })

  it("the box of the code among its shipment's", () => {
    expect(boxOf({ boxes, seq: 3 })?.seq).toBe(3)
    expect(boxOf({ boxes, seq: 9 })).toBeNull()
  })

  it('signed out: the door this device knows, else the page asks', () => {
    expect(signInDoor({ portal: true, office: false })).toBe('portal')
    expect(signInDoor({ portal: false, office: true })).toBe('office')
    expect(signInDoor({ portal: true, office: true })).toBeNull()
    expect(signInDoor({ portal: false, office: false })).toBeNull()
    // The QR names a portal: a new device goes there; a device of the office stays the office's; one that knows both is asked.
    expect(signInDoor({ portal: false, office: false, qr: true })).toBe('portal')
    expect(signInDoor({ portal: false, office: true, qr: true })).toBe('office')
    expect(signInDoor({ portal: true, office: true, qr: true })).toBeNull()
  })

  it("the QR's `p` names the portal, checked as the sign-in checks it; anything else is no portal", () => {
    expect(qrPortal('seed-a~SCA')).toEqual({ tenant: 'seed-a', company: 'SCA' })
    for (const bad of [undefined, '', 'seed-a', '~SCA', 'seed-a~SCA~x', 'seed a~SCA', '//evil.example~SCA', 'seed-a~S/CA', 'seed-a%7ESCA', ['seed-a~SCA', 'seed-b~SCB']]) expect(qrPortal(bad), String(bad)).toBeNull()
    expect(signInHref(boxHref('SH-1-2'), null, qrPortal('seed-a~SCA'))).toBe('/p/signin?tenant=seed-a&company=SCA&next=%2Fbox%2FSH-1-2')
  })
})

describe('one act, one name', () => {
  it('the customer says "It is here", as of a package, under the portal’s own name and colour, with the picture of its order; the factory says "Received"', () => {
    const customer = draw('open')
    expect(textOf(customer)).toContain('It is here')
    expect(textOf(customer)).not.toContain('Received')
    expect(textOf(customer)).toContain('Pelletteria Esempio')
    expect(customer).toContain('data-brand=')
    expect(customer).toContain('fw-rpic')
    const office = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell', BOX_NS]) }, createElement(BoxPageView, { model: { ...officeBoxData('SH-1-2', { number: 'SH-1', seq: 2, company: { id: 'c', code: 'DEMO', name: 'Demo' }, alsoIn: [], boxes: sampleBoxes() }), busy: null, failure: null, byScan: false } })))
    expect(textOf(office)).toContain('Received')
    expect(office).not.toContain('fw-boxpage-brand')
    expect(office).not.toContain('fw-rpic')
  })
  it('the same words on a package and after the scan, in both languages', () => {
    for (const locale of ['en', 'it'] as const) for (const key of ['receive', 'page.received', 'bothReceived']) expect(CATALOGUE[locale]['box-receipt']![`customer.${key}`], `${locale} ${key}`).toBeTruthy()
    expect(CATALOGUE.en['box-receipt']!['customer.receive']).toBe(CATALOGUE.en['portal-packages']!['page.here'])
  })
})
