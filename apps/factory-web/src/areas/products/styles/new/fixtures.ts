import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { WithMessages } from '../../../../record-panels/i18n'
import type { Design, LikeProduct, Made, Offer, StillOpen } from './api'
import { NEW_NS, newForm, withProduct, withWay } from './model'
import { NewProductWindow, type NewProductActions, type NewProductModel } from './view/NewProductWindow'

/** Made-up products and designs of "A new product", for its tests and its design cases. */
const product = (id: string, name: string, extra: Partial<LikeProduct> = {}): LikeProduct => ({ id, code: `DEMO-${id}`.toUpperCase(), name, productType: 'SUIT', kind: 'Race suit', kindId: '00000000-0000-4000-8000-000000000001', customer: null, picture: null, ordered: null, sizes: ['44', '46', '48', '60'], madeToMeasure: true, colours: ['Black', 'Red', 'White'], parts: { steps: 6, materials: 14, label: 'Demo label, class AA', pictures: 2 }, certificates: [], needsCertificate: false, ...extra })
const design = (id: string, name: string, extra: Partial<Design> = {}): Design => ({ id, code: `VR-${id}`.toUpperCase(), name, productType: 'SUIT', kind: 'Race suit', kindId: null, customer: { id: 'p1', name: 'Demo Riders' }, picture: null, order: { id: 'o1', number: 'SO-0110' }, madeOn: '2027-03-01', files: 2, ...extra })

export const RACE = product('rs26', 'Race suit 2026', { ordered: '2027-03-02', certificates: ['CE-DEMO-1'], needsCertificate: true })
export const TEAM = product('ts04', 'Team suit', { customer: { id: 'p2', name: 'Demo Racing' }, ordered: '2027-02-10' })
export const HOODIE = product('hd01', 'Hoodie', { productType: 'OTHER', kind: 'Hoodie', kindId: '00000000-0000-4000-8000-000000000004', sizes: ['S'], madeToMeasure: false, colours: [], parts: { steps: 0, materials: 3, label: null, pictures: 0 } })
export const BORA = design('d1', 'Winter suit Bora')
export const RAIN = design('d2', 'Rain jacket', { order: null, customer: { id: 'p2', name: 'Demo Racing' }, files: 0 })
export const OFFER: Offer = { products: [RACE, TEAM, HOODIE], designs: [BORA, RAIN], guess: 'rs26', may: { release: true, certificate: true } }
export const MADE: Made = { product: { id: 'new', code: 'DEMO-NEW', name: 'Race suit 2027', version: 3 }, released: true, stops: [], copied: { steps: 6, materials: 14, colours: 3, label: true, pictures: 0, certificates: [] }, certificateWaits: null, notes: [], asked: [], askFailed: false, mayUndo: true }
export const OPEN: StillOpen = {
  things: [
    { code: 'CERTIFICATE', stops: 'LAW', words: null, mine: false, who: 'Quinn Quality', ask: 'CERTIFICATE' },
    { code: 'CHECK', stops: 'RELEASE', words: 'A made-up check.', mine: true, who: null, ask: null },
    { code: 'RELEASE', stops: 'ASKS', words: null, mine: true, who: null, ask: null },
    { code: 'PICTURE', stops: 'NOTHING', words: null, mine: true, who: null, ask: null },
    { code: 'PRICE', stops: 'NOTHING', words: null, mine: false, who: 'Otto Owner', ask: null },
  ],
  waits: false,
  like: { id: 'rs26', code: 'DEMO-RS26', name: 'Race suit 2026' },
  has: { sizes: 4, steps: 6, materials: 14, colours: 3, label: true },
}

const nothing = () => undefined
const windowActions: NewProductActions = { onForm: nothing, onFind: nothing, onChoosing: nothing, onMake: nothing, onLater: nothing, onClose: nothing }
const like = { ...withProduct(newForm(), RACE), name: 'Race suit 2027' }
const windowModel = (over: Partial<NewProductModel> = {}): NewProductModel => ({ form: like, offer: OFFER, find: '', choosing: false, kinds: [{ id: RACE.kindId!, name: 'Race suit', productType: 'SUIT' }], lists: [{ id: 'scale-1', name: 'EU 44 to 60', codes: ['44', '46', '48', '50', '52', '54', '56', '58', '60'] }], heldAt: 'NAME', customers: [{ id: 'p1', name: 'Demo Riders' }], busy: false, held: null, tried: false, problem: null, ...over })

export const designScreen = defineDesignScreen<NewProductModel>({
  screen: 'SCR-040-new',
  title: 'Products › A new product',
  view: ({ model }) => createElement(WithMessages, { namespaces: [NEW_NS, 'products'] }, createElement(NewProductWindow, { model, actions: windowActions })),
  cases: [
    { id: 'like', label: 'Like one we make', model: windowModel() },
    { id: 'design', label: 'From a customer’s design', model: windowModel({ form: withWay(like, 'DESIGN', OFFER) }) },
    { id: 'empty', label: 'Empty', model: windowModel({ form: withWay(like, 'EMPTY', OFFER) }) },
    { id: 'empty-no-right', label: 'Empty: a "no" of riding clothing that this person may not say', model: windowModel({ form: { ...withWay(like, 'EMPTY', OFFER), protects: false }, later: true, problem: 'Riding clothing usually protects. Only a person who keeps the declarations of conformity says that it does not.' }) },
    { id: 'held', label: 'Pressed too early: what is missing', model: windowModel({ form: newForm(), held: 'Pick the product it is like.', tried: true }) },
  ],
})
