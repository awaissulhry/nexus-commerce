import { createElement, useEffect } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { PACKING } from '../../../basket/fixtures'
import { onFloor, signedInFrame } from '../../../frame/fixtures'
import { phoneHead } from '../../../frame/phone-head'
import { phoneNavOf } from '../../../frame/phone-nav'
import type { QueueItem } from '../../../queue/model'
import type { BenchCarton, BenchPackaging } from '../carton/api'
import type { Box, Boxes, BoxPage, BoxPiece, BoxRow, Package, PackagePiece } from './api'
import { closedBoxes, labelState, nextBox, openBoxOf, pieceRows, stageOf, type LabelState } from './model'
import { BoxView, type BoxViewModel } from './view/BoxView'

/**
 * Packing a box (SCR-098) on a phone and on a table's tablet: made-up boxes of made-up customers ("SEED-…"), as the server answers them; what
 * the page says about them comes from the page's own rules (./model.ts), so a case never shows what the live page would not.
 */

const TODAY = '2026-12-22'
const NOW = Date.parse('2026-12-22T09:00:00.000Z')
const PERSON = 'worker-demo-packer'

const drawing = (tone: string, path: string): BoxPiece['picture'] => ({
  fileId: `file-${tone.slice(1)}`,
  src: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#eef1f5"/><path d="${path}" fill="${tone}" stroke="#1b2430" stroke-width="1.6"/></svg>`)}`,
  expiresAt: '2026-12-22T21:00:00.000Z',
})
const JACKET = 'M22 10l10 5 10-5 12 8-5 34H15l-5-34z'
const GLOVES = 'M20 52V30l-6-8 6-4 6 8V12h6v14l3-15h5l-2 16 6-10 5 3-7 18v14z'
const SHIRT = 'M20 12h24l12 10-6 8-6-4v28H20V26l-6 4-6-8z'

const piece = (cellId: string, name: string, colour: string, size: string | null, quantity: number, packed: number, picture: BoxPiece['picture']): BoxPiece => ({ cellId, name, colour, size, quantity, packed, picture })
export const SUIT = (packed = 0) => piece('cell-suit', 'Racing suit', 'Black and red', null, 1, packed, drawing('#c03a34', JACKET))
export const GLOVE = (packed = 0) => piece('cell-glove', 'Racing gloves', 'Black', 'L', 1, packed, drawing('#2d3a4d', GLOVES))
export const JERSEY = (packed = 0, quantity = 1) => piece('cell-jersey', 'Team shirt', 'White', 'M', quantity, packed, drawing('#f6f7f9', SHIRT))

const row = (extra: Partial<BoxRow>): BoxRow => {
  const contents = extra.contents ?? [SUIT(), GLOVE(), JERSEY()]
  return {
    shipmentId: 'box-1',
    number: 'SH-2026-0007',
    status: 'DRAFT',
    customer: 'SEED-B4',
    package: { id: 'pack-7', seq: 7 },
    courier: 'Seed Express',
    way: 'COURIER',
    day: TODAY,
    pieces: contents.reduce((sum, entry) => sum + entry.quantity, 0),
    packed: contents.reduce((sum, entry) => sum + entry.packed, 0),
    boxes: 0,
    waits: null,
    hold: null,
    packer: null,
    paper: null,
    labelsDue: [],
    contents,
    ...extra,
  }
}

export const NEXT = row({ shipmentId: 'box-2', number: 'SH-2026-0009', customer: 'SEED-K2', package: null, contents: [JERSEY(0, 6)], day: '2026-12-23' })
export const BOXES: Boxes = {
  today: TODAY,
  here: true,
  toPack: [
    row({}),
    NEXT,
    row({ shipmentId: 'box-3', customer: 'SEED-R1', package: null, courier: null, way: 'DRIVER', contents: [GLOVE()], packer: { name: 'Omar Demo', hidden: false, mine: false, since: '2026-12-22T08:20:00.000Z' } }),
    row({ shipmentId: 'box-4', customer: 'SEED-M9', package: { id: 'pack-3', seq: 3 }, contents: [SUIT()], paper: { missing: ['DECLARATION'], who: { name: 'Quinn Demo', others: 0 }, asked: null } }),
    row({ shipmentId: 'box-5', customer: 'SEED-A6', package: { id: 'pack-4', seq: 4 }, contents: [SUIT(1), GLOVE()], waits: { quantity: 1, until: '2026-12-29' }, day: '2026-12-29' }),
  ],
  packed: [row({ shipmentId: 'box-6', customer: 'SEED-T5', package: null, status: 'PACKED', contents: [JERSEY(2, 2)] })],
  waiting: 4,
  more: false,
}

/** A box whose order is only for named people, as somebody who is not named reads it: no picture, no product, no colour, no customer. */
const unnamed = (contents: readonly BoxPiece[]): BoxPiece[] => contents.map((entry) => ({ ...entry, name: '', colour: '', picture: null }))
export const CLOSED_ROW = row({ shipmentId: 'box-7', number: 'SH-2026-0011', onlyNamed: true, customer: 'SH-2026-0011', package: null, contents: unnamed([SUIT(), GLOVE()]) })
export const BOXES_CLOSED: Boxes = { ...BOXES, toPack: [CLOSED_ROW, NEXT, row({ ...CLOSED_ROW, shipmentId: 'box-8', number: 'SH-2026-0012', customer: 'SH-2026-0012', contents: unnamed([JERSEY()]) })], packed: [] }

/** What the first page of a device that stands nowhere reads: the first three, and how many wait. */
export const BOXES_WAIT: Boxes = { ...BOXES, here: false, toPack: BOXES.toPack.slice(0, 3), packed: [], more: BOXES.toPack.length > 3 }

const basket = (cellId: string, code: string, box: number | null, quantity = 1): Box['baskets'][number] => ({ cellId, code, quantity, box })
const BASKETS = [basket('cell-suit', 'BN-DEMO-0466J1-7', null), basket('cell-glove', 'BN-DEMO-0467J1-7', null), basket('cell-jersey', 'BN-DEMO-0468J1-7', null)]
const filled = (codes: readonly string[], seq = 1) => BASKETS.map((entry) => (codes.includes(entry.code) ? { ...entry, box: seq } : entry))

export const PACKAGING: BenchPackaging[] = [
  { id: 'type-s', name: 'Box S', kind: 'BOX', innerLengthCm: '30', innerWidthCm: '20', innerHeightCm: '15', tareKg: '0.3', maxWeightKg: '5' },
  { id: 'type-m', name: 'Box M', kind: 'BOX', innerLengthCm: '60', innerWidthCm: '40', innerHeightCm: '20', tareKg: '0.6', maxWeightKg: '15' },
  { id: 'type-l', name: 'Box L', kind: 'BOX', innerLengthCm: '80', innerWidthCm: '60', innerHeightCm: '40', tareKg: '1.1', maxWeightKg: '25' },
  { id: 'type-p', name: 'Pallet', kind: 'PALLET', innerLengthCm: '120', innerWidthCm: '80', innerHeightCm: null, tareKg: '20', maxWeightKg: null },
]
export const carton = (seq: number, garments: number, extra: Partial<BenchCarton> = {}): BenchCarton => ({ id: `carton-${seq}`, version: 1, seq, closed: false, cartonNumber: null, cartonCount: null, marksPrintedAt: null, marksCurrent: false, marksPrintedBefore: false, marksJob: null, oldLabelMayCome: false, oldLabelFirst: false, labelled: false, packagingType: null, grossWeightKg: null, netWeightKg: null, garments, contents: [], ...extra })
export const shut = (seq: number, of: number, garments: number, kg: string, extra: Partial<BenchCarton> = {}): BenchCarton => carton(seq, garments, { closed: true, cartonNumber: seq, cartonCount: of, marksCurrent: true, marksPrintedBefore: true, grossWeightKg: kg, ...extra })

export function page(box: Partial<Box>, cartons: readonly BenchCarton[]): BoxPage {
  const whole: Box = {
    ...row({}),
    baskets: BASKETS,
    points: true,
    note: { needed: true, number: null, printable: false, who: { name: 'Mina Demo', others: 1 } },
    sends: { name: 'Mina Demo', others: 1 },
    courierNumber: { value: null, scannable: true },
    courierLabels: null,
    photos: 0,
    noCard: [],
    typedSizes: [],
    lastPhoto: null,
    openAgain: null,
    ...box,
  }
  whole.pieces = whole.contents.reduce((sum, entry) => sum + entry.quantity, 0)
  whole.packed = whole.contents.reduce((sum, entry) => sum + entry.packed, 0)
  return {
    today: TODAY,
    box: whole,
    bench: {
      shipment: { id: whole.shipmentId, number: whole.number, status: whole.status, version: 4 },
      hold: null,
      grid: [],
      cartons: [...cartons],
      allReleased: true,
      openCartonId: cartons.find((entry) => !entry.closed)?.id ?? null,
      packagingTypes: PACKAGING,
      suggestedPackagingTypeId: 'type-m',
      problems: [],
    },
  }
}

const own = (id: string, name: string, colour: string, size: string | null): PackagePiece => ({ salesOrderLineId: `line-${id}`, sizeKey: size ?? 'MTM', name, colour, size })
export const PACK: Package = {
  id: 'pack-7',
  seq: 7,
  asked: null,
  lastStep: null,
  lines: [
    { id: 'pl-suit', piece: own('suit', 'Racing suit', 'Black and red', null), sends: [{ piece: own('suit', 'Racing suit', 'Black and red', null), quantity: 1, boxed: 1 }], waits: 0, readyOn: null, where: null, other: null },
    {
      id: 'pl-glove',
      piece: own('glove', 'Racing gloves', 'Black', 'L'),
      sends: [{ piece: own('glove', 'Racing gloves', 'Black', 'L'), quantity: 1, boxed: 0 }],
      waits: 0,
      readyOn: null,
      where: null,
      other: { quantity: 1, same: own('glove2', 'Racing gloves', 'Black', 'L'), pieces: [own('glove3', 'Racing gloves', 'Red', 'L')], canLeaveOut: true },
    },
    { id: 'pl-jersey', piece: own('jersey', 'Team shirt', 'White', 'M'), sends: [{ piece: own('jersey', 'Team shirt', 'White', 'M'), quantity: 1, boxed: 0 }], waits: 0, readyOn: null, where: null, other: null },
  ],
}
const ASKED: Package = { ...PACK, asked: 'OFFICE' }
const WAITS: Package = { ...PACK, lines: [PACK.lines[0]!, { ...PACK.lines[1]!, sends: [], waits: 1, readyOn: '2026-12-29', where: { en: 'Stitching', it: 'Cucitura' }, other: null }] }

const said = (tone: 'good' | 'saved' | 'bad', title: string, body: string | null = null) => ({ tone, title, body, at: 1 })
const keptScan = (code: string): QueueItem => ({ kind: 'shipping.carton.scan', payload: { shipmentId: 'box-1', code }, recordedAt: null, refusal: null }) as unknown as QueueItem

type Extra = Partial<Omit<BoxViewModel, 'page' | 'stage' | 'rows' | 'done'>> & { readonly fresh?: boolean; readonly notes?: readonly string[]; readonly labels?: Readonly<Record<string, LabelState>>; readonly keptScans?: readonly QueueItem[]; readonly tablet?: boolean }

export function model(boxPage: BoxPage | null, extra: Extra = {}): BoxViewModel {
  const { fresh = false, notes = [], labels = {}, keptScans = [], tablet = false, ...rest } = extra
  const rows = boxPage ? pieceRows(boxPage.box, keptScans) : []
  const saved = rows.reduce((sum, entry) => sum + entry.saved, 0)
  const open = boxPage ? openBoxOf(boxPage.bench) : null
  const online = rest.frame?.online ?? true
  return {
    frame: signedInFrame('tile.pack', {
      operator: { name: 'Sana Demo' },
      station: { name: 'Packing table 1', site: 'Stabilimento Demo Nord' },
      ...(tablet ? {} : { device: 'phone' as const, showHome: false, phone: { nav: phoneNavOf({ leader: false, onChain: false, path: '/floor/pack', from: 'home' }), person: PERSON } }),
    }),
    state: boxPage ? 'ready' : 'list',
    boxes: BOXES,
    page: boxPage,
    stage: boxPage ? stageOf(boxPage, saved) : null,
    rows,
    kept: keptScans.length,
    pack: null,
    said: null,
    use: null,
    elsewhere: false,
    openBoxId: open?.id ?? null,
    choose: false,
    resting: false,
    next: boxPage ? nextBox(BOXES.toPack, boxPage.box.shipmentId) : null,
    weight: { open: false, pieces: open?.garments ?? 0, all: boxPage ? boxPage.box.packed >= boxPage.box.pieces : false, types: PACKAGING, suggestedId: 'type-m', before: [], points: boxPage?.box.points ?? false, online, busy: false, kept: keptScans.length, problem: null },
    other: { line: null, busy: false, problem: null },
    takeOut: null,
    courier: { open: false, busy: false, problem: null },
    done: boxPage ? { box: boxPage.box, boxes: closedBoxes(boxPage.bench).map((entry) => ({ carton: entry, label: labels[entry.id] ?? labelState({ current: entry.marksCurrent, job: null, problem: false }), why: labels[entry.id] === 'failed' ? 'validation_failed' : null })), fresh, online, busy: null, settling: false, bare: boxPage.bench.cartons.find((entry) => entry.closed && entry.grossWeightKg === null)?.seq ?? null, rtl: rest.rtl ?? false, locale: rest.locale ?? 'en', notes } : null,
    undo: null,
    busy: false,
    now: NOW,
    locale: 'en',
    rtl: false,
    ...rest,
  }
}

/** The page as the live app shows it: this phone stands at Packing. */
function PackDesign({ model: shown }: { readonly model: BoxViewModel }) {
  useEffect(() => phoneHead.noteDepartment(PERSON, PACKING), [])
  return createElement(BoxView, { model: shown, onAction: () => undefined })
}

const ONE_IN = page({ contents: [SUIT(1), GLOVE(), JERSEY()], baskets: filled(['BN-DEMO-0466J1-7']) }, [carton(1, 1)])
// Two shirts lie in a basket with a card, two more came without one.
const LOOSE = page({ package: null, contents: [SUIT(1), JERSEY(0, 4)], baskets: [...filled(['BN-DEMO-0466J1-7']).filter((entry) => entry.cellId === 'cell-suit'), { cellId: 'cell-jersey', code: 'BN-DEMO-0468J1-7', quantity: 2, box: null }], noCard: [{ cellId: 'cell-jersey', code: 'WO-2026-0012', quantity: 2 }] }, [carton(1, 1)])
// Box 1 was opened again while box 2 is begun.
const BOTH = page({ contents: [SUIT(1), GLOVE(1), JERSEY()], baskets: filled(['BN-DEMO-0466J1-7', 'BN-DEMO-0467J1-7']) }, [carton(1, 1), carton(2, 1)])
const FULL = page({ contents: [SUIT(1), GLOVE(1), JERSEY(1)], baskets: filled(['BN-DEMO-0466J1-7', 'BN-DEMO-0467J1-7', 'BN-DEMO-0468J1-7']) }, [carton(1, 3)])
const PACKED = page({ status: 'PACKED', contents: [SUIT(1), GLOVE(1), JERSEY(1)], baskets: filled(['BN-DEMO-0466J1-7', 'BN-DEMO-0467J1-7', 'BN-DEMO-0468J1-7']), points: false }, [shut(1, 1, 3, '6.2')])
const TWO = page({ status: 'PACKED', contents: [SUIT(1), GLOVE(1), JERSEY(1)], baskets: BASKETS.map((entry) => ({ ...entry, box: entry.cellId === 'cell-suit' ? 1 : 2 })), points: false, photos: 1, lastPhoto: { id: 'photo-1' }, courierNumber: { value: '1Z999AA10123456784', scannable: true } }, [shut(1, 2, 1, '4.1'), shut(2, 2, 2, '2.3')])
const offline = signedInFrame('tile.pack', { online: false, pending: 1, device: 'phone', showHome: false, phone: { nav: phoneNavOf({ leader: false, onChain: false, path: '/floor/pack', from: 'home' }), person: PERSON } })

export const designScreen = defineDesignScreen<BoxViewModel>({
  screen: 'SCR-098',
  title: 'Pack a box',
  view: onFloor(PackDesign),
  cases: [
    { id: 'list', label: 'Boxes to pack', model: model(null) },
    { id: 'list-tablet', label: 'Boxes to pack, on a tablet', model: model(null, { tablet: true }) },
    { id: 'list-empty', label: 'Nothing to pack', model: model(null, { boxes: { today: TODAY, here: true, toPack: [], packed: [], waiting: 0, more: false } }) },
    { id: 'loading', label: 'Loading', model: model(null, { state: 'loading', boxes: null }) },
    { id: 'offline', label: 'No network, nothing read yet', model: model(null, { state: 'offline', boxes: null, frame: offline }) },
    { id: 'unavailable', label: 'The office does not answer', model: model(null, { state: 'unavailable' }) },
    { id: 'not-found', label: 'No such box', model: model(null, { state: 'notFound' }) },
    { id: 'no-permission', label: 'Not a packer', model: model(null, { state: 'noPermission' }) },
    { id: 'open', label: 'A box just opened', model: model(page({}, [])) },
    { id: 'list-named', label: 'Boxes of an order that is only for named people, for who is not named', model: model(null, { boxes: BOXES_CLOSED }) },
    { id: 'open-named', label: 'One of them, opened', model: model(page({ onlyNamed: true, number: 'SH-2026-0011', customer: 'SH-2026-0011', package: null, contents: unnamed([SUIT(), GLOVE(), JERSEY()]) }, [])) },
    { id: 'scan-in', label: 'A basket went in', model: model(ONE_IN, { said: said('good', 'Racing suit is in the box'), pack: PACK }) },
    { id: 'wrong', label: 'A wrong piece', model: model(ONE_IN, { said: said('bad', 'Not for this box', 'Put it back.') }) },
    { id: 'wrong-tag', label: 'The barcode of the hang tag', model: model(ONE_IN, { said: said('bad', 'That is only the hang tag', 'Scan the card of the basket. No card? Press the piece in the list.') }) },
    { id: 'wrong-label', label: 'The label of another box lies on the table', model: model(ONE_IN, { said: said('bad', 'That is the label of another box', 'This box is not ready yet.'), elsewhere: true }) },
    { id: 'two-open', label: 'Two boxes open: which one the pieces go into', model: model(BOTH, { openBoxId: 'carton-1' }) },
    { id: 'wrong-same', label: 'The same piece of another order', model: model(ONE_IN, { said: said('bad', 'It is for another order', 'It is the same piece. You can use it here.'), use: 'SAME', pack: PACK }) },
    { id: 'saved', label: 'No network: the scan is kept', model: model(ONE_IN, { said: said('saved', 'Saved on this phone', 'It goes when the network is back.'), frame: offline, keptScans: [keptScan('BN-DEMO-0467J1-7')] }) },
    { id: 'choose', label: 'A label with no size: tap the piece', model: model(ONE_IN, { said: said('bad', 'Which piece is it?', 'Tap it in the list.'), choose: true }) },
    { id: 'weight', label: 'The last scan asks the weight', model: model(FULL, { weight: { open: true, pieces: 3, all: true, types: PACKAGING, suggestedId: 'type-m', before: [], points: true, online: true, busy: false, kept: 0, problem: null }, resting: true }) },
    { id: 'weight-pick', label: 'No box is picked: the button says what is missing', model: model(FULL, { weight: { open: true, pieces: 3, all: true, types: PACKAGING, suggestedId: null, before: [], points: true, online: true, busy: false, kept: 0, problem: null }, resting: true }) },
    { id: 'weight-offline', label: 'No network: the box stays open', model: model(FULL, { weight: { open: true, pieces: 3, all: true, types: PACKAGING, suggestedId: 'type-m', before: [], points: true, online: false, busy: false, kept: 0, problem: null }, resting: true, frame: offline }) },
    { id: 'weight-refused', label: 'The last press did not go through', model: model(FULL, { weight: { open: true, pieces: 3, all: true, types: PACKAGING, suggestedId: 'type-m', before: [], points: true, online: true, busy: false, kept: 0, problem: 'The office does not answer now. Press once more.' }, resting: true }) },
    { id: 'weight-own', label: 'A new factory has no box types: the size is typed once', model: model(FULL, { weight: { open: true, pieces: 3, all: true, types: [], suggestedId: null, before: [], points: false, online: true, busy: false, kept: 0, problem: null }, resting: true }) },
    { id: 'weight-before', label: 'The next box: the size typed before is picked', model: model(FULL, { weight: { open: true, pieces: 3, all: true, types: [], suggestedId: null, before: [{ lengthCm: '40', widthCm: '30', heightCm: '20' }, { lengthCm: '60', widthCm: '40.5', heightCm: '40' }], points: false, online: true, busy: false, kept: 0, problem: null }, resting: true }) },
    { id: 'full', label: 'All in, the weight window closed', model: model(FULL) },
    { id: 'done', label: 'Closed and printing', model: model(PACKED, { fresh: true, labels: { 'carton-1': 'printing' }, undo: { words: 'SEED-B4 is packed', busy: false } }) },
    { id: 'done-two', label: 'Two boxes, later from the list', model: model(TWO) },
    { id: 'label-failed', label: 'The label did not print', model: model(PACKED, { fresh: true, labels: { 'carton-1': 'failed' } }) },
    { id: 'label-slow', label: 'The label waits at the printer', model: model(PACKED, { fresh: true, labels: { 'carton-1': 'slow' } }) },
    { id: 'label-sent', label: 'The printer has the label and says no more', model: model(PACKED, { labels: { 'carton-1': 'sent' } }) },
    { id: 'label-old', label: 'The address changed: its label is not good any more', model: model(PACKED, { labels: { 'carton-1': 'old' } }) },
    { id: 'label-pdf', label: 'The label was made as a PDF: only who stands there knows whether it is on', model: model(PACKED, { labels: { 'carton-1': 'madePdf' } }) },
    { id: 'two-labels', label: 'An older label is at the printer already: which one is right', model: model(page({ ...PACKED.box }, PACKED.bench.cartons.map((entry) => ({ ...entry, oldLabelMayCome: true, oldLabelFirst: true }))), { labels: { 'carton-1': 'printing' } }) },
    { id: 'two-labels-failed', label: 'The new label did not print, the old one may still come out', model: model(page({ ...PACKED.box }, PACKED.bench.cartons.map((entry) => ({ ...entry, oldLabelMayCome: true }))), { labels: { 'carton-1': 'failed' } }) },
    { id: 'not-weighed', label: 'Closed without a weight, not marked packed: the weight first', model: model(page({ ...PACKED.box, status: 'DRAFT' }, PACKED.bench.cartons.map((entry) => ({ ...entry, grossWeightKg: null, netWeightKg: null })))) },
    { id: 'opened-again', label: 'Opened again: its old label goes away', model: model(page({ ...FULL.box }, [carton(1, 3, { marksPrintedBefore: true, packagingType: { id: 'type-m', name: 'Box M', kind: 'BOX' } })])) },
    { id: 'opened-again-sent', label: 'Opened again: its old label is at the printer already', model: model(page({ ...FULL.box }, [carton(1, 3, { marksPrintedBefore: true, oldLabelMayCome: true, packagingType: { id: 'type-m', name: 'Box M', kind: 'BOX' } })])) },
    { id: 'courier-label', label: 'The courier\'s label is bought (test)', model: model(page({ ...PACKED.box, courierLabels: { boxes: 1, test: true, printable: true }, courierNumber: { value: 'TEST-0001', scannable: false }, openAgain: 'COURIER_LABEL', note: { needed: true, number: 'DDT-2026-0031', printable: true, who: null } }, PACKED.bench.cartons)) },
    { id: 'not-marked', label: 'Every box closed, not marked packed', model: model(page({ ...PACKED.box, status: 'DRAFT' }, PACKED.bench.cartons)) },
    { id: 'taken', label: 'Somebody else packs it', model: model(page({ packer: { name: 'Omar Demo', hidden: false, mine: false, since: '2026-12-22T08:20:00.000Z' } }, [])) },
    { id: 'hold', label: 'On hold', model: model(page({ hold: 'CREDIT' }, [])) },
    { id: 'paper', label: 'A paper of the law is missing', model: model(page({ ...FULL.box, paper: { missing: ['DECLARATION', 'LEAFLET'], who: { name: 'Quinn Demo', others: 0 }, asked: null } }, FULL.bench.cartons)) },
    { id: 'other', label: 'Another piece', model: model(ONE_IN, { pack: PACK, other: { line: PACK.lines[1]!, busy: false, problem: null }, resting: true }) },
    { id: 'asked', label: 'The office is asked', model: model(ONE_IN, { pack: ASKED, undo: { words: 'Sent to the office', busy: false } }) },
    { id: 'waits', label: 'A piece joins later', model: model(page({ contents: [SUIT(1)], waits: { quantity: 1, until: '2026-12-29' }, day: '2026-12-29', baskets: [basket('cell-suit', 'BN-DEMO-0466J1-7', 1)] }, [carton(1, 1)]), { pack: WAITS }) },
    { id: 'put-in', label: 'In from the list: a basket whose card is not read, and a piece without a card', model: model(LOOSE, { takeOut: pieceRows(LOOSE.box).find((entry) => entry.put.length > 0)!, resting: true }) },
    { id: 'take-out', label: 'Take a basket out', model: model(ONE_IN, { takeOut: pieceRows(ONE_IN.box)[0]!, resting: true }) },
    { id: 'courier-number', label: 'The number of the courier\'s sticker', model: model(PACKED, { courier: { open: true, busy: false, problem: null } }) },
    { id: 'tablet', label: 'A tablet at the packing table', model: model(ONE_IN, { tablet: true, said: said('good', 'Racing suit is in the box'), pack: PACK }) },
    { id: 'tablet-done', label: 'A tablet, closed', model: model(PACKED, { tablet: true, fresh: true, labels: { 'carton-1': 'printed' } }) },
  ],
})
