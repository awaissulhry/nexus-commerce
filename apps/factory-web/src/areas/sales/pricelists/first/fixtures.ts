import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { FirstPrice, PricePlace } from './api'
import type { FirstPriceModel } from './model'
import { FirstPriceView } from './view/FirstPriceView'

/** "What does it cost?" with made-up data: empty, typed, for one customer, and each thing that stands in the way. */

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
export const FREE: PricePlace = { no: null, price: null, others: false, list: null, until: null }
export const place = (no: PricePlace['no'], price: string | null = null): PricePlace => ({ no, price: asMoney('price', price), others: false, list: { id: id(9), name: 'Standard prices' }, until: null })
export const JACKET = { id: id(1), code: 'DEMO-JKT', name: 'Demo jacket' }
export const SUIT = { id: id(2), code: 'DEMO-SUIT', name: 'Demo race suit' }
const CUSTOMERS = [{ id: id(5), name: 'Demo Racing' }, { id: id(6), name: 'Demo Moto' }]

export const answerOf = (over: Partial<FirstPrice> = {}): FirstPrice => ({
  company: { id: id(3), name: 'Seed Leather' },
  currency: 'EUR',
  product: { ...JACKET, open: true, oneBrand: false, found: 'YES' },
  products: [],
  closes: null,
  everyone: FREE,
  notReached: 0,
  own: [],
  ownMore: 0,
  customer: null,
  may: { everyone: true, customer: true },
  ...over,
})
export const modelOf = (over: Partial<FirstPriceModel> = {}, answer: Partial<FirstPrice> = {}): FirstPriceModel => ({
  prefix: '/w/SEED',
  reading: 'ready',
  answer: answerOf(answer),
  product: JACKET,
  picks: false,
  products: [],
  typed: '',
  whose: 'everyone',
  customers: CUSTOMERS,
  customer: null,
  busy: false,
  problem: null,
  ...over,
})
const forOne = (at: PricePlace, may = true): Partial<FirstPrice> => ({ customer: { ...CUSTOMERS[0]!, ...at, may } })
const FirstPriceDesign = ({ model }: { model: FirstPriceModel }) => createElement(FirstPriceView, { model })

export const designScreen = defineDesignScreen<FirstPriceModel>({
  screen: 'SCR-106-PRICE',
  title: 'What does it cost?',
  view: FirstPriceDesign,
  cases: [
    { id: 'empty', label: 'Opened from a product: nothing typed yet', model: modelOf() },
    { id: 'typed', label: 'A price typed: Save', model: modelOf({ typed: '480' }) },
    { id: 'first', label: 'The first price of the company: other products have none yet', model: modelOf({ typed: '480' }, { closes: 3 }) },
    { id: 'own-lists', label: 'Two customers have price lists of their own', model: modelOf({ typed: '480' }, { notReached: 2 }) },
    { id: 'pick', label: 'Opened from the list of what is not ready: more products without a price', model: modelOf({ product: null, picks: true, products: [JACKET, SUIT] }, { product: null, everyone: null }) },
    { id: 'draft', label: 'A product that is not in use yet: nobody finds it', model: modelOf({ typed: '39,90' }, { product: { ...JACKET, open: true, oneBrand: false, found: 'DRAFT' } }) },
    { id: 'pick-one', label: 'For one customer: the products without a price of their own', model: modelOf({ product: null, picks: true, products: [JACKET, SUIT], whose: 'one', customer: CUSTOMERS[0]! }, { product: null, everyone: null, customer: { ...CUSTOMERS[0]!, ...FREE, may: true } }) },
    { id: 'one', label: 'For one customer', model: modelOf({ typed: '450', whose: 'one', customer: CUSTOMERS[0]! }, forOne(FREE)) },
    { id: 'priced', label: 'It costs something already', model: modelOf({ typed: '470' }, { everyone: place('PRICED', '480') }) },
    { id: 'agreed', label: 'One customer with an agreed price', model: modelOf({ typed: '450', whose: 'one', customer: CUSTOMERS[0]! }, forOne({ ...place('AGREED'), list: null })) },
    { id: 'tomorrow', label: 'Their price list was taken away today', model: modelOf({ typed: '450', whose: 'one', customer: CUSTOMERS[0]! }, forOne({ ...place('TOMORROW'), list: null })) },
    { id: 'written', label: 'A list is written and does not count yet', model: modelOf({ typed: '480' }, { everyone: place('WRITTEN') }) },
    { id: 'wrong', label: 'A number that can be read two ways', model: modelOf({ typed: '1.500' }) },
    { id: 'own-customers', label: 'Who keeps some customers alone', model: modelOf({ whose: 'one' }, { may: { everyone: false, customer: true } }) },
    { id: 'none', label: 'Every product has a price', model: modelOf({ product: null, picks: false }, { product: null, everyone: null }) },
    { id: 'failed', label: 'Not read', model: modelOf({ reading: 'failed', answer: null, product: null }) },
  ],
})
