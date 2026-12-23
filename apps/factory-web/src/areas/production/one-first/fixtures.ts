import { createElement } from 'react'
import { defineDesignScreen } from '../../../lib/design/design-screen'
import { WithMessages } from '../../../record-panels/i18n'
import type { OneFirst } from './api'
import { firstPick, ONE_FIRST_NS, samePick } from './model'
import { OneFirstWindow, type OneFirstModel } from './view/OneFirstWindow'

/** Made-up orders of "Make one first". */
export const OFFER: OneFirst = {
  order: { id: 'order-1', number: 'SO-0120', version: 3 },
  piece: null,
  pieces: [],
  lines: [
    { salesOrderLineId: 'line-1', label: 'Demo race suit · black', sizes: [{ size: '48', open: 2 }, { size: '50', open: 4 }, { size: '52', open: 3 }], speaksFor: 9 },
    { salesOrderLineId: 'line-2', label: 'Demo race suit · red', sizes: [{ size: '50', open: 1 }, { size: '52', open: 1 }], speaksFor: 2 },
  ],
  refusal: null,
  may: { start: true, answer: false },
}
const nothing = () => undefined
const model = (over: Partial<OneFirstModel> = {}): OneFirstModel => ({ offer: OFFER, pick: firstPick(OFFER), busy: false, stops: [], refusal: null, another: null, old: null, ...over })
/** The piece that is there, after the customer asked for a change. */
export const THERE: NonNullable<OneFirst['piece']> = { id: 'piece-1', version: 2, state: 'CHANGE', step: 'CHANGE', salesOrderLineId: 'line-1', label: 'Demo race suit · black', size: '50', workOrder: { id: 'wo-1', number: 'WO-1' }, basket: null, note: 'The logo higher.', other: null, ask: null, lost: false, another: { may: true, counts: null, lines: [OFFER.lines[0]!] }, startedAt: '2026-01-10T08:00:00Z', answeredAt: '2026-01-14T08:00:00Z', mayTakeBack: false }
const again: OneFirst = { ...OFFER, piece: THERE, pieces: [THERE], lines: [OFFER.lines[1]!] }

export const designScreen = defineDesignScreen<OneFirstModel>({
  screen: 'SCR-080-one-first',
  title: 'Production › Now: Make one first',
  view: ({ model: window }) => createElement(WithMessages, { namespaces: [ONE_FIRST_NS] }, createElement(OneFirstWindow, { model: window, actions: { onPick: nothing, onOld: nothing, onMake: nothing, onClose: nothing } })),
  cases: [
    { id: 'pick', label: 'Which piece: one is picked already', model: model() },
    { id: 'another', label: 'Another one in place of the piece that is there', model: model({ offer: again, another: THERE.id, pick: samePick({ piece: THERE }), old: 'OUT' }) },
    { id: 'another-counts', label: 'The piece that is there is with the customer', model: model({ offer: { ...again, pieces: [{ ...THERE, another: { ...THERE.another, counts: 'WITH_CUSTOMER' } }] }, another: THERE.id, pick: samePick({ piece: THERE }), old: 'COUNTS' }) },
    { id: 'stopped', label: 'A stop of the server', model: model({ stops: ['Made-up: the certificate does not cover this product.'] }) },
    { id: 'reading', label: 'Reading', model: model({ offer: null, pick: null }) },
  ],
})
