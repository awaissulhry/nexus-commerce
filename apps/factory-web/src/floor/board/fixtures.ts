import { createElement } from 'react'
import { defineDesignScreen } from '../../lib/design/design-screen'
import { DEMO_SITE, onFloor, signedInFrame } from '../frame/fixtures'
import { FloorFrameView, type FrameModel } from '../frame/view/FloorFrameView'
import { phoneNavOf } from '../frame/phone-nav'
import type { BoardDepartment, FloorBoard, FloorBoardCard } from './api'
import { FloorBoardView, type FloorBoardModel } from './view/BoardView'

/**
 * The team leader's board, on a phone (chips and rows) and on a tablet (columns). Made-up baskets of a made-up plant: every state a card has, a long
 * name, two teams on one basket, a department with nothing in it. No customer's name: the floor reads codes.
 */

const department = (number: number, name: string, tone: string, icon: string, it: string, ur: string): BoardDepartment => ({ id: `dept-${number}`, number, name, shortName: name, nameI18n: { it, ur }, tone, icon }) as BoardDepartment
const DEPARTMENTS = [
  department(7, 'Design', 'indigo', 'pencil', 'Design', 'ڈیزائن'),
  department(1, 'Pattern', 'blue', 'ruler', 'Cartamodello', 'پیٹرن'),
  department(2, 'Cutting', 'orange', 'scissors', 'Taglio', 'کٹنگ'),
  department(3, 'Patch & print', 'pink', 'layers', 'Patch e stampa', 'پیچ ورک اور پرنٹنگ'),
  department(4, 'Stitching', 'cyan', 'shirt', 'Cucitura', 'سلائی'),
  department(5, 'Quality check', 'purple', 'shield-check', 'Controllo qualità', 'کوالٹی چیک'),
  department(6, 'Packing', 'yellow', 'package', 'Imballaggio', 'پیکنگ'),
] as const

const RIVA = { id: 'team-riva', name: 'Team Riva', pictureKind: 'ICON', pictureIcon: 'shirt', pictureColour: 'pink' }
const MONTE = { id: 'team-monte', name: 'Team Monte', pictureKind: 'ICON', pictureIcon: 'scissors', pictureColour: 'orange' }

let made = 0
const basket = (at: BoardDepartment | null, extra: Partial<FloorBoardCard> = {}): FloorBoardCard => {
  made += 1
  const code = `B-${String(400 + made).padStart(4, '0')}`
  return { bundleId: `basket-${made}`, code, picture: null, customerCode: 'DEMO-7', customer: { code: 'DEMO-7' }, step: at ? { operationId: `op-${at.number}`, department: at } : null, state: 'WAITING', flags: null, team: RIVA, teams: [RIVA], worker: null, label: 'Knee slider', pieces: 20, material: 'Black', ...extra }
}

const [DESIGN, PATTERN, CUTTING, PRINTING, STITCHING, QUALITY, PACKING] = DEPARTMENTS
const BASKETS: Readonly<Record<string, readonly FloorBoardCard[]>> = {
  [DESIGN.id]: [basket(DESIGN)],
  [PATTERN.id]: [],
  [CUTTING.id]: [
    basket(CUTTING, { state: 'WORKING', label: 'Motorcycle race suit, two pieces', pieces: 12, worker: { name: 'Carla Cutter', mine: false }, material: 'Cowhide, white and red' }),
    basket(CUTTING, { label: 'Demo jacket', pieces: 40, flags: { late: true } }),
    basket(CUTTING, { state: 'PAUSED', label: 'Glove', pieces: 100 }),
  ],
  [PRINTING.id]: [basket(PRINTING, { teams: [RIVA, MONTE], flags: { newDesign: true } })],
  [STITCHING.id]: [
    basket(STITCHING, { state: 'WORKING', label: 'Demo jacket', pieces: 25, flags: { problem: { callId: 'call-1' } }, worker: { name: 'Omar Operator', mine: true } }),
    basket(STITCHING, { label: 'Made to measure suit', pieces: null, toMeasure: { paper: true }, material: null }),
  ],
  [QUALITY.id]: [basket(QUALITY, { state: 'WORKING', label: 'Back protector', pieces: 60, worker: { name: 'Quinn Quality', mine: false } })],
  [PACKING.id]: [basket(PACKING, { label: 'Demo jacket', pieces: 18, onHold: true })],
}
const board = (of: (all: readonly FloorBoardCard[]) => readonly FloorBoardCard[] = (all) => all): FloorBoard => ({ columns: DEPARTMENTS.map((one) => ({ department: one, baskets: [...of(BASKETS[one.id] ?? [])] })), readyToShip: [...of([basket(null, { state: 'READY', label: 'Demo jacket', pieces: 30 })])] })
const FULL = board()
const NOTHING = board(() => [])

interface BoardScreenModel {
  readonly frame: FrameModel
  readonly board: FloorBoardModel
}
const BoardScreen = ({ model }: { readonly model: BoardScreenModel }) => createElement(FloorFrameView, { frame: model.frame, onFrame: () => undefined }, createElement(FloorBoardView, { model: model.board, onAction: () => undefined }))

const screen = (extra: Partial<FloorBoardModel> = {}, frame: Partial<FrameModel> = {}): BoardScreenModel => ({
  frame: signedInFrame('tile.board', { operator: { name: 'Tilde Team-leader' }, station: { name: null, site: DEMO_SITE }, device: 'phone', showHome: false, phone: { nav: phoneNavOf({ leader: true, onChain: false, path: '/floor/board', from: null }), person: 'leader-demo' }, ...frame }),
  board: { leader: true, scope: 'floor', chip: CUTTING.id, board: FULL, state: 'ready', online: true, readAt: 0, team: { id: RIVA.id, name: RIVA.name }, ...extra },
})

export const designScreen = defineDesignScreen<BoardScreenModel>({
  screen: 'SCR-floor-board',
  title: "Floor: the leader's board",
  view: onFloor(BoardScreen),
  cases: [
    { id: 'whole-floor', label: 'Whole floor: every state of a basket', model: screen() },
    { id: 'my-team', label: 'My team', model: screen({ scope: 'team' }) },
    { id: 'problem', label: 'The department with a problem', model: screen({ chip: STITCHING.id }) },
    { id: 'no-basket', label: 'A department with nothing in it', model: screen({ chip: PATTERN.id }) },
    { id: 'empty', label: 'No basket at all', model: screen({ board: NOTHING }) },
    { id: 'offline', label: 'No network: the board of the last read', model: screen({ online: false }, { online: false }) },
    { id: 'loading', label: 'Reading', model: screen({ board: null, state: 'loading', chip: null }) },
    { id: 'failed', label: 'Not read', model: screen({ board: null, state: 'failed', chip: null }) },
    { id: 'no-leader', label: 'Not for a worker', model: screen({ leader: false, board: null, chip: null }) },
  ],
})
