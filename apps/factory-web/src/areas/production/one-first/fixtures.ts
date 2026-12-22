import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { WithMessages } from '../../../record-panels/i18n'
import type { OneFirst } from './api'
import { firstPick, ONE_FIRST_NS } from './model'
import { OneFirstWindow, type OneFirstModel } from './view/OneFirstWindow'

/** Made-up orders of "Make one first". */
export const OFFER: OneFirst = {
  order: { id: 'order-1', number: 'SO-0120', version: 3 },
  piece: null,
  lines: [
    { salesOrderLineId: 'line-1', label: 'Demo race suit · black', sizes: [{ size: '48', open: 2 }, { size: '50', open: 4 }, { size: '52', open: 3 }] },
    { salesOrderLineId: 'line-2', label: 'Demo race suit · red', sizes: [{ size: '50', open: 1 }] },
  ],
  open: 10,
  refusal: null,
  may: { start: true, answer: false },
}
const nothing = () => undefined
const model = (over: Partial<OneFirstModel> = {}): OneFirstModel => ({ offer: OFFER, pick: firstPick(OFFER), busy: false, stops: [], refusal: null, ...over })

export const designScreen = defineDesignScreen<OneFirstModel>({
  screen: 'SCR-080-one-first',
  title: 'Production › Now: Make one first',
  view: ({ model: window }) => createElement(WithMessages, { namespaces: [ONE_FIRST_NS] }, createElement(OneFirstWindow, { model: window, actions: { onPick: nothing, onMake: nothing, onClose: nothing } })),
  cases: [
    { id: 'pick', label: 'Which piece: one is picked already', model: model() },
    { id: 'stopped', label: 'A stop of the server', model: model({ stops: ['Made-up: the certificate does not cover this product.'] }) },
    { id: 'reading', label: 'Reading', model: model({ offer: null, pick: null }) },
  ],
})
