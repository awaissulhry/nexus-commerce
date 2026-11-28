import { defineDesignScreen } from '../../../../../../lib/design/design-screen'
import { DEMO_DESIGN_PAGE, DEMO_SIZES_PAGE } from '../demo-pages'
import { quickPlaceOf, usualPlaceOf, type Place } from './model'
import { PlaceScanCodeView, type PlaceScanCodeViewModel } from './view/PlaceScanCodeView'

/**
 * owb-ss4b step 4.4, owb-ss-lm2c (look match) — "Place the scan code" in the design index (`/design/SCR-owb-place-scan-code`): never
 * placed (the usual place; Go to the print…), a saved place moved (it saves by itself), stopped at 20 mm (the line says why), the
 * measurement page of a piece, a printed order (Print this page again…), a reader who may not open the pages. The pages are made-up
 * drawings (the index reads no file). Made-up data only.
 */

const ACROSS = { src: DEMO_DESIGN_PAGE, widthMm: 297, heightMm: 210, pages: 1 }
const UPRIGHT = { src: DEMO_SIZES_PAGE, widthMm: 210, heightMm: 297, pages: 1 }
const PIECES = [
  { salesOrderLineId: 'line-1', label: 'Race suit 1', fileId: 'file-1', measurement: { fileId: 'file-1m', contentType: 'application/pdf' } },
  { salesOrderLineId: 'line-2', label: 'Race suit 2', fileId: 'file-2', measurement: null },
  { salesOrderLineId: 'line-3', label: 'Gloves', fileId: 'file-3', measurement: null },
]
const SAVED = { salesOrderLineId: 'line-1', fileId: 'file-1', page: 1, xMm: 255, yMm: 28, sizeMm: 30, version: 2, placedAt: '2026-11-27T09:00:00.000Z', placedBy: { name: 'Dina Designer' } }
const model = (place: Place, over: Partial<PlaceScanCodeViewModel> = {}): PlaceScanCodeViewModel => ({
  open: true,
  state: 'ready',
  readProblem: null,
  pieces: PIECES,
  pieceIndex: 0,
  kind: 'DESIGN',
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

export const designScreen = defineDesignScreen<PlaceScanCodeViewModel>({
  screen: 'SCR-owb-place-scan-code',
  title: 'Place the scan code — drag, pull the corner, the size, six quick places, never under 20 mm; it saves by itself (owb-ss4b, owb-ss-lm2c)',
  view: PlaceScanCodeView,
  cases: [
    { id: 'usual', label: 'Never placed: the usual place', model: model(usualPlaceOf(ACROSS)), note: 'Top right, 20 mm, 10 mm in. A move saves by itself.' },
    { id: 'moved', label: 'A saved place, moved', model: model(quickPlaceOf('BOTTOM_LEFT', 30, ACROSS), { saved: SAVED, savedNow: true }), note: 'Saved a moment after the move ended.' },
    { id: 'stopped', label: 'Stopped at 20 mm', model: model({ xMm: 10, yMm: 10, sizeMm: 20 }, { saved: SAVED, why: { key: 'place.why.min', params: { min: 20 } } }) },
    { id: 'measurements', label: 'The measurement page of a piece', model: model(usualPlaceOf(UPRIGHT), { kind: 'MEASUREMENTS', drawn: UPRIGHT }) },
    { id: 'printed', label: 'A printed order: Print this page again…', model: model(usualPlaceOf(ACROSS), { saved: { ...SAVED, ...usualPlaceOf(ACROSS) }, act: 'printAgain', pieceIndex: 1 }) },
    { id: 'not-for-you', label: 'A reader who may not open the pages', model: { ...model(usualPlaceOf(ACROSS)), state: 'failed', readProblem: 'place.notForYou' } },
  ],
})
