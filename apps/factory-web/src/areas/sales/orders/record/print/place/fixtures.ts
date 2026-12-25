import { createElement } from 'react'
import { defineDesignScreen } from '../../../../../../lib/design/design-screen'
import { WithMessages } from '../../../../../../record-panels/i18n'
import { DEMO_DESIGN_PAGE } from '../demo-pages'
import { quickPlaceOf, usualPlaceOf, type Place } from './model'
import { PlaceScanCodeView, type PlaceScanCodeViewModel } from './view/PlaceScanCodeView'

/**
 * owb-ss4b step 4.4, owb-ss-lm2c (look match) — "Place the scan code" in the design index (`/design/SCR-owb-place-scan-code`): never
 * placed (the usual place; Go to the print…), a saved place moved (it saves by itself), stopped at 20 mm (the line says why), a
 * printed order (Print this page again…), a reader who may not open the pages. The pages are made-up
 * drawings (the index reads no file). Made-up data only.
 */

const ACROSS = { src: DEMO_DESIGN_PAGE, widthMm: 297, heightMm: 210, pages: 1 }
// owr-s3-6: race suit 1 has a measurement page too (the switch shows); the others a design page only.
const PIECES = [
  { salesOrderLineId: 'line-1', label: 'Race suit 1', kinds: ['DESIGN', 'MEASUREMENTS'] as const, codeNumber: 'SO-2026-0101-1' },
  { salesOrderLineId: 'line-2', label: 'Race suit 2', kinds: ['DESIGN'] as const, codeNumber: 'SO-2026-0101-2' },
  { salesOrderLineId: 'line-3', label: 'Gloves', kinds: ['DESIGN'] as const, codeNumber: 'WO-2026-0042' },
]
const UPRIGHT = { src: DEMO_DESIGN_PAGE, widthMm: 210, heightMm: 297, pages: 1 }
const SAVED = { salesOrderLineId: 'line-1', fileId: 'file-1', page: 1, xMm: 255, yMm: 28, sizeMm: 30, version: 2, placedAt: '2026-11-27T09:00:00.000Z', placedBy: { name: 'Dina Designer' } }
const model = (place: Place, over: Partial<PlaceScanCodeViewModel> = {}): PlaceScanCodeViewModel => ({
  open: true,
  state: 'ready',
  readProblem: null,
  pieces: PIECES,
  pieceIndex: 0,
  pageKind: 'DESIGN',
  drawn: ACROSS,
  drawFailed: false,
  place,
  saved: null,
  why: null,
  busy: false,
  savedNow: false,
  writeProblem: null,
  act: 'goPrint',
  ...over,
})

/** With its own words, as the page gives them: without them the buttons drew their keys. */
function PlaceScanCodeCase({ model: shown }: { model: PlaceScanCodeViewModel }) {
  return createElement(WithMessages, { namespaces: ['print-start', 'shipments'] }, createElement(PlaceScanCodeView, { model: shown }))
}

export const designScreen = defineDesignScreen<PlaceScanCodeViewModel>({
  screen: 'SCR-owb-place-scan-code',
  title: 'Place the scan code — drag, pull the corner, the size, six quick places, never under 20 mm; it saves by itself (owb-ss4b, owb-ss-lm2c)',
  view: PlaceScanCodeCase,
  cases: [
    { id: 'usual', label: 'Never placed: the usual place', model: model(usualPlaceOf(ACROSS)), note: 'Top right, 37 mm (12.5 % of the width), as the design. A move saves by itself.' },
    { id: 'moved', label: 'A saved place, moved', model: model(quickPlaceOf('BOTTOM_LEFT', 30, ACROSS), { saved: SAVED, savedNow: true }), note: 'Saved a moment after the move ended.' },
    { id: 'stopped', label: 'Stopped at 20 mm', model: model({ xMm: 10, yMm: 10, sizeMm: 20 }, { saved: SAVED, why: { key: 'place.why.min', params: { min: 20 } } }) },
    { id: 'printed', label: 'A printed order: Print this page again…', model: model(usualPlaceOf(ACROSS), { saved: { ...SAVED, ...usualPlaceOf(ACROSS) }, act: 'printAgain', pieceIndex: 1 }) },
    // owr-s3-6 (COVERAGE O2; prototype ui.js qrModal): the switch on the measurement page — the usual place there is bottom right.
    { id: 'measurement-page', label: 'The measurement page: its code at the usual place, bottom right', model: model(usualPlaceOf(UPRIGHT, 'MEASUREMENTS'), { pageKind: 'MEASUREMENTS', drawn: UPRIGHT }), note: 'Placed and saved the same way; its own row.' },
    { id: 'not-for-you', label: 'A reader who may not open the pages', model: { ...model(usualPlaceOf(ACROSS)), state: 'failed', readProblem: 'place.notForYou' } },
  ],
})
