import { createElement } from 'react'
import { defineDesignScreen } from '../lib/design/design-screen'
import { sampleBoxes, withReceived } from '../lib/box-receipt/design-data'
import { BOX_NS } from '../lib/box-receipt/model'
import { WithMessages } from '../record-panels/i18n'
import type { BoxPageModel } from './model'
import { BoxNotFoundView, BoxPageView, BoxSignInView, BoxUnavailableView } from './view/BoxPageView'

/** SCR-box-page — `/box/<code>`, what the QR on a box opens (Design 2, 2026-12-22). Made-up data only. */

type Case = { kind: 'box'; model: BoxPageModel } | { kind: 'not-found' | 'not-found-customer' | 'sign-in' | 'sign-in-both' | 'unavailable' }

const page = (over: Partial<BoxPageModel> = {}): Case => ({
  kind: 'box',
  model: { door: 'portal', code: 'SH-48213-2', number: 'SH-48213', seq: 2, boxes: sampleBoxes(), ...(over.door === 'office' ? { brand: null, orderId: null } : { brand: { name: 'Pelletteria Esempio', logoUrl: null, logoDarkUrl: null, accent: '#7a1f3d' }, orderId: 'order-1' }), shipmentHref: '#', company: null, alsoIn: [], busy: null, failure: null, scanned: false, byScan: false, ...over },
})

const drawn = (model: Case) => {
  if (model.kind === 'box') return createElement(BoxPageView, { model: model.model })
  if (model.kind === 'not-found' || model.kind === 'not-found-customer') return createElement(BoxNotFoundView, { customer: model.kind === 'not-found-customer' })
  if (model.kind === 'sign-in' || model.kind === 'sign-in-both') return createElement(BoxSignInView, { portalHref: model.kind === 'sign-in' ? null : '#', officeHref: '#' })
  return createElement(BoxUnavailableView, {})
}
const BoxCase = ({ model }: { model: Case }) => createElement(WithMessages, { namespaces: [BOX_NS], children: drawn(model) })

export const designScreen = defineDesignScreen<Case>({
  screen: 'SCR-box-page',
  title: 'A box\'s QR: what is inside, and "It is here" (the office: "Received")',
  view: BoxCase,
  cases: [
    { id: 'open', label: 'On the way: what is inside, Received at the bottom', model: page() },
    { id: 'received', label: 'Received: the green head, what is still to come, Undo', model: page({ boxes: withReceived(sampleBoxes(), [1, 2]) }) },
    { id: 'last-to-come', label: 'Scanned, the last one to come: nothing is marked, one big button', model: page({ scanned: true, boxes: withReceived(sampleBoxes(), [1, 3]) }) },
    { id: 'by-scan', label: 'It marked itself: the foot says so, Undo', model: page({ scanned: true, byScan: true, boxes: withReceived(sampleBoxes(), [1, 2]) }) },
    { id: 'last-own', label: 'The last box, in the minute after its own press: Undo', model: page({ scanned: true, byScan: true, boxes: { ...withReceived(sampleBoxes(), [1, 2, 3]), state: 'DELIVERED' } }) },
    { id: 'last', label: 'The last box, later: delivered; Undo is the factory\'s', model: page({ boxes: { ...withReceived(sampleBoxes(), [1, 2, 3]), state: 'DELIVERED', may: { receive: true, held: null, undoHeld: 'DELIVERED' } } }) },
    { id: 'at-our-warehouse', label: 'The last box at our warehouse: the shipment arrived there', model: page({ door: 'office', company: 'SCA', boxes: { ...withReceived(sampleBoxes(), [1, 2, 3]), state: 'AT_OUR_WAREHOUSE' } }) },
    { id: 'not-left', label: 'Not sent yet: no button, and why', model: page({ boxes: { ...withReceived(sampleBoxes(), []), state: 'PACKING', may: { receive: true, held: 'NOT_LEFT', undoHeld: 'NOT_LEFT' } } }) },
    { id: 'reader', label: 'A person who may only read', model: page({ boxes: sampleBoxes({ may: { receive: false, held: null, undoHeld: null } }) }) },
    { id: 'office-two-companies', label: 'The office: the same code in another company', model: page({ door: 'office', company: 'SCA', alsoIn: [{ name: 'Seed Factory B S.r.l.', href: '#' }] }) },
    { id: 'failed', label: 'Not saved', model: page({ failure: 'failed' }) },
    { id: 'not-found', label: 'A wrong code, and somebody else\'s box', model: { kind: 'not-found' } },
    { id: 'not-found-customer', label: 'The same for a customer, who may hold a box that has not left yet', model: { kind: 'not-found-customer' } },
    { id: 'sign-in', label: 'Signed out on a new device, an older label: which door, and where the portal\'s address is', model: { kind: 'sign-in' } },
    { id: 'sign-in-both', label: 'Signed out on a device that knows both doors', model: { kind: 'sign-in-both' } },
    { id: 'unavailable', label: 'The API is away', model: { kind: 'unavailable' } },
  ],
})
