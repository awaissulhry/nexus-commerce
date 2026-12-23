import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FLOOR_NOTE_TILE_CODES, FLOOR_NOTE_TILES } from '@nexus/factory-domain/production/floornotes/rules'
import { messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { basketNameOf, basketRefOf } from '../lib/production/basket-name'
import { basketTeamsOf } from '../lib/production/basket-teams'
import type { CardMessage } from '../lib/record-thread/card/model'
import { MessageCard } from '../lib/record-thread/card/view/MessageCard'
import { render, textOf } from '../lib/record-thread/parts/testing'
import { boardSchema as officeBoardSchema } from '../areas/production/baskets/api'
import { card as officeCard } from '../areas/production/baskets/fixtures'
import { BasketCard as OfficeBasketCard } from '../areas/production/baskets/view/BasketCard'
import type { BasketRead } from './basket/api'
import { basketRead, CUTTING, FRAME, PATCH, QUALITY, STITCHING } from './basket/fixtures'
import { deptOf, dockOf, elsewhereOf, qualityOf, stepBarOf, viewOf, type BasketView } from './basket/model'
import { BasketPageView, type BasketPageViewModel } from './basket/page/view/BasketPageView'
import { PHOTO_TILE_CODE, photoNotePayload } from './basket/photo/model'
import { STEPS_READY } from './basket/steps'
import { floorBoardSchema, type FloorBoardCard } from './board/api'
import { FloorBoardView } from './board/view/BoardView'
import { forgetSessionLocales, keepSessionLocale, readSessionLocale, sessionKeyOf, type SessionLocaleMemory } from './session-locale'

/**
 * owr-s5-f4 — the floor's LOW rows of the live walk look18 (FLOOR finish plan rows 8, 14 N5, 15 N6, 16 N8, 18 N11), to match the prototype
 * (P = design/order-workflow-2026-11-25/prototype/js). Every name is made up.
 *   row 8  the Photo button's note: its own tile PHOTO (never a note tile) → "Photo: ‹department›" (P fplus.js:212); the office chat's tag
 *          names the basket once ("For the floor · B-0405", P ui.js:98), never "B-BN-…"
 *   N5     another team's basket in ANOTHER department: P's card "This basket is in another department · ‹its department› · Take it here"
 *          (P floor.js:50-53); the other-team card ("Help: take it") only in my department; a restricted basket keeps its lock
 *   N6     the session's language survives a reload for THIS session only; another session reads none; sign-out forgets it
 *   N8     a held basket: no server English sentence; a work order on hold = the head's "On hold" chip only (P fplus.js:94)
 *   N11    a basket of two teams together carries BOTH team marks on the boards (P ui.js:105 basketTeamBadges)
 */

// fl8's help parts read the floor app: a page drawn alone draws their places empty (the page's own parts are what is held here).
vi.mock('./basket/help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))

const draw = (element: ReactElement) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board']) }, element))
const view = (read: BasketRead): BasketView => viewOf(read)!
const pageModel = (read: BasketRead, extra: Partial<BasketPageViewModel> = {}): BasketPageViewModel => {
  const v = view(read)
  const dock = dockOf({ view: v, scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: qualityOf(v.quality, v.quality?.steps ?? []) })
  return {
    frame: { ...FRAME, title: 'Basket B-0431' },
    state: 'ready',
    refusal: null,
    read,
    view: v,
    bar: stepBarOf(v, 'en'),
    readAt: 0,
    speechLang: 'en-GB',
    scanned: false,
    leader: false,
    stepsReady: STEPS_READY,
    helpReady: false,
    designWords: null,
    designPending: false,
    elsewhere: elsewhereOf(v),
    dock: { dock, next: deptOf(v.next.department, 'en'), here: deptOf(CUTTING, 'en'), canAsk: false, busy: false, problem: null },
    qc: null,
    stepsOpen: false,
    askOpen: false,
    photo: null,
    online: true,
    ...extra,
  }
}

describe('row 8 — the Photo button\'s note: "Photo: ‹department›" (P fplus.js:212 fphoto)', () => {
  it('the Photo button sends its own tile PHOTO, which the API takes and no note window offers', () => {
    expect(PHOTO_TILE_CODE).toBe('PHOTO')
    expect(photoNotePayload({ basket: basketRead().basket!, place: { operationId: 'op-4' } } as never, 'file-1')).toMatchObject({ tileCode: 'PHOTO', fileIds: ['file-1'], bundleId: 'bnd-0431', workOrderOperationId: 'op-4' })
    expect(FLOOR_NOTE_TILE_CODES).toContain('PHOTO')
    // The Operation screen's note window draws FLOOR_NOTE_TILES: the Photo button's tile is never among them.
    expect(FLOOR_NOTE_TILES.map((tile) => tile.code)).not.toContain('PHOTO')
    const noteView = readFileSync(new URL('./tasks/scans/view/NoteView.tsx', import.meta.url), 'utf8')
    expect(noteView).toContain('FLOOR_NOTE_TILES.map(')
  })

  it('the office chat\'s floor tag names the basket ONCE from its card code ("For the floor · B-0405", never "B-BN-…")', () => {
    expect(basketRefOf('BN-NZ-0405-1')).toBe('0405')
    expect(basketRefOf('0405')).toBe('0405')
    expect(`B-${basketRefOf('BN-NZ-0405-1')}`).toBe(basketNameOf('BN-NZ-0405-1'))
    const note: CardMessage = { id: 'm-photo', kind: 'floor', channel: 'APP', author: 'Petra Printer', authorKind: 'WORKER', at: '2026-12-03T11:08:00.000Z', body: 'Photo: Patch & print', mentions: [], files: [], floor: { workOrderId: 'wo-0104', workOrderNumber: 'WO-0104-1', basketCode: 'BN-NZ-0405-1' } }
    const tagged = textOf(render(createElement(MessageCard, { message: note, context: { partyName: 'Made-up Racing', canReadFiles: true, canReply: true, canTask: true } })))
    expect(tagged).toContain('For the floor · B-0405')
    expect(tagged).not.toContain('B-BN-')
    expect(tagged).toContain('Photo: Patch & print')
    // A floor note of no basket (the floor chat OFF: the Photo note is not linked to its basket) keeps the plain tag.
    const plain = textOf(render(createElement(MessageCard, { message: { ...note, floor: { ...note.floor!, basketCode: null } }, context: { partyName: 'Made-up Racing', canReadFiles: true, canReply: true, canTask: true } })))
    expect(plain).toContain('For the floor')
    expect(plain).not.toContain('For the floor ·')
  })
})

describe('N5 — another team\'s basket in ANOTHER department: P\'s "in another department" card (P floor.js:50-53)', () => {
  /** Another team's basket at Stitching (its route's step 4), read on a phone of another department (`here`). */
  const otherTeamAt = (here: BasketRead['here'], can: Partial<NonNullable<BasketRead['can']>> = {}): BasketRead =>
    basketRead({ restricted: 'OTHER_TEAM', here, can: { ...basketRead().can!, start: false, done: false, ...can } })
  /** The phone stands in Quality, the basket's next step: Take it here goes to op-5. */
  const ELSEWHERE_ON_ROUTE = { departmentId: 'dept-5', sameDepartment: false, onRoute: true, takeHereOperationId: 'op-5' }

  it('the dock: Take it here when the server says it may (can.moveForward), else nothing; here: none (the card\'s "Help: take it")', () => {
    expect(dockOf({ view: view(otherTeamAt(ELSEWHERE_ON_ROUTE)), scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: null })).toEqual({ kind: 'takeHere', operationId: 'op-5' })
    expect(dockOf({ view: view(otherTeamAt(ELSEWHERE_ON_ROUTE, { moveForward: false })), scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: null })).toEqual({ kind: 'none' })
    expect(dockOf({ view: view(otherTeamAt({ departmentId: 'dept-4', sameDepartment: true, onRoute: true, takeHereOperationId: null })), scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: null })).toEqual({ kind: 'none' })
    // Not on its route there: its next step and Ask your team leader, as any basket.
    expect(dockOf({ view: view(otherTeamAt({ departmentId: 'dept-2', sameDepartment: false, onRoute: false, takeHereOperationId: null })), scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: null })).toEqual({ kind: 'offRoute' })
    // A restricted basket elsewhere: still no dock (its lock).
    expect(dockOf({ view: view(basketRead({ restricted: 'RESTRICTED', here: ELSEWHERE_ON_ROUTE })), scanned: false, leader: false, designPending: false, stepsReady: STEPS_READY, quality: null })).toEqual({ kind: 'none' })
  })

  it('the page: "This basket is in another department.", its department, Take it here in MY department\'s colour — no team chip, no "Help: take it"', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(otherTeamAt(ELSEWHERE_ON_ROUTE), { dock: { ...pageModel(otherTeamAt(ELSEWHERE_ON_ROUTE)).dock, here: deptOf(QUALITY, 'en') } }), onAction: () => undefined }))
    expect(html).toContain('<bdi>B-0431</bdi>')
    expect(html).toContain('This basket is in another department.')
    // Where it is now: its department (Stitching, the step it stands at).
    expect(html).toContain('Stitching')
    expect(html).toContain('Take it here')
    expect(html).not.toContain('This basket is with another team.')
    expect(html).not.toContain('Take it for the other team')
    expect(html).not.toContain('Team Noor')
    // Nothing of the other team's work: no facts, no tiles.
    expect(html).not.toContain('Kangaroo')
    expect(html).not.toContain('SEED-C1')
  })

  it('in MY department it stays the other-team card ("This basket is with another team", the team chip, ONE "Help: take it")', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(otherTeamAt({ departmentId: 'dept-4', sameDepartment: true, onRoute: true, takeHereOperationId: null }), { dock: { ...pageModel(basketRead()).dock, here: deptOf(STITCHING, 'en') } }), onAction: () => undefined }))
    expect(html).toContain('This basket is with another team.')
    expect(html).toContain('Team Noor')
    expect(html.split('Take it for the other team').length - 1).toBe(1)
    expect(html).not.toContain('This basket is in another department.')
  })

  it('no department picked on the phone: the other-team card as before (its take says "Pick your department first")', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(otherTeamAt({ departmentId: null, sameDepartment: false, onRoute: false, takeHereOperationId: null })), onAction: () => undefined }))
    expect(html).toContain('This basket is with another team.')
    expect(html).not.toContain('This basket is in another department.')
  })

  it('a RESTRICTED basket in another department keeps its lock (need to know)', () => {
    const html = draw(createElement(BasketPageView, { model: pageModel(basketRead({ restricted: 'RESTRICTED', here: ELSEWHERE_ON_ROUTE })), onAction: () => undefined }))
    expect(html).toContain('Only a named worker opens this basket.')
    expect(html).not.toContain('This basket is in another department.')
    expect(html).not.toContain('Take it here')
  })
})

describe('N6 — the session\'s language survives a reload, for THIS session only', () => {
  const memory = (): SessionLocaleMemory & { value: string | null } => {
    const box = { value: null as string | null, get: () => box.value, set: (value: string) => void (box.value = value), remove: () => void (box.value = null) }
    return box
  }
  const omar = sessionKeyOf({ worker: { id: 'worker-omar' }, session: { startedAt: '2026-12-03T12:00:00.000Z' } })
  const omarAgain = sessionKeyOf({ worker: { id: 'worker-omar' }, session: { startedAt: '2026-12-03T13:00:00.000Z' } })
  const petra = sessionKeyOf({ worker: { id: 'worker-petra' }, session: { startedAt: '2026-12-03T12:00:00.000Z' } })

  it('kept for the session that chose it; read back after a reload (a fresh read of the same memory)', () => {
    const tab = memory()
    expect(readSessionLocale(tab, omar)).toBeNull()
    keepSessionLocale(tab, omar, 'ur')
    expect(readSessionLocale(tab, omar)).toBe('ur')
    keepSessionLocale(tab, omar, 'en')
    expect(readSessionLocale(tab, omar)).toBe('en')
  })

  it('another person on the same device, or the same person\'s NEW sign-in, reads none; a crew keeps each one\'s own', () => {
    const tab = memory()
    keepSessionLocale(tab, omar, 'ur')
    expect(readSessionLocale(tab, petra)).toBeNull()
    expect(readSessionLocale(tab, omarAgain)).toBeNull()
    keepSessionLocale(tab, petra, 'it')
    expect(readSessionLocale(tab, omar)).toBe('ur')
    expect(readSessionLocale(tab, petra)).toBe('it')
  })

  it('sign-out forgets every one; a broken or foreign value reads as none', () => {
    const tab = memory()
    keepSessionLocale(tab, omar, 'ur')
    forgetSessionLocales(tab)
    expect(tab.value).toBeNull()
    expect(readSessionLocale(tab, omar)).toBeNull()
    tab.value = '{not json'
    expect(readSessionLocale(tab, omar)).toBeNull()
    tab.value = JSON.stringify([[omar, 'xx']])
    expect(readSessionLocale(tab, omar)).toBeNull()
  })

  it('the floor app keeps the choice on the pick, reads it back for the session after a load, and forgets it at sign-out', () => {
    const app = readFileSync(new URL('./FloorApp.tsx', import.meta.url), 'utf8')
    expect(app).toContain('keepSessionLocale(sessionMemory, sessionKeyOf(me), action.locale)')
    expect(app).toContain('setSessionLocale(readSessionLocale(sessionMemory, sessionKey))')
    expect(app).toContain('if (sessionKey === null) return forgetSessionLocales(sessionMemory)')
    expect(app).toMatch(/setSessionLocale\(null\)\n\s+forgetSessionLocales\(sessionMemory\)/)
  })
})

describe('N8 — a held basket shows no server English (P fplus.js:94 fHold: the "On hold" chip)', () => {
  const SENTENCE = 'Work order WO-2026-0100 is on hold (Other): its bundles are not scanned until the hold is lifted.'
  const NO_ACTS: NonNullable<BasketRead['can']> = { start: false, done: false, moveForward: false, moveBack: false, route: false, give: false, flag: false, late: false, takeOver: false }

  it('a work order on hold: the head\'s ONE "On hold" chip, no hold card, never the sentence or the work order number', () => {
    const base = basketRead({ can: NO_ACTS })
    const html = draw(createElement(BasketPageView, { model: pageModel({ ...base, hold: { kind: 'HOLD', words: SENTENCE }, basket: { ...base.basket!, onHold: true } }), onAction: () => undefined }))
    expect(html).toContain('On hold')
    expect(html).not.toContain(SENTENCE)
    expect(html).not.toContain('WO-2026-0100')
    expect(html).not.toContain('fw-bk-needs')
  })

  it('a quality hold or a first piece: its kind in the floor\'s words, never the sentence', () => {
    for (const kind of ['QUALITY_HOLD', 'FIRST_PIECE'] as const) {
      const html = draw(createElement(BasketPageView, { model: pageModel(basketRead({ hold: { kind, words: SENTENCE }, can: NO_ACTS })), onAction: () => undefined }))
      expect(html).toContain('fw-bk-needs')
      expect(html).toContain(kind === 'QUALITY_HOLD' ? 'Quality hold' : 'Waits for the first piece check')
      expect(html, kind).not.toContain(SENTENCE)
    }
  })
})

describe('N11 — a basket of two teams together carries BOTH team marks on the boards (P ui.js:105 basketTeamBadges)', () => {
  const TILDE = { id: 'team-tilde', name: 'Team Tilde', pictureKind: 'ICON', pictureIcon: 'shirt', pictureColour: 'cyan' }
  const LENA = { id: 'team-lena', name: 'Team Lena', pictureKind: 'ICON', pictureIcon: 'layers', pictureColour: 'pink' }

  it('the ONE rule: every team of the answer; an older answer its one team; none: none', () => {
    expect(basketTeamsOf({ team: TILDE, teams: [TILDE, LENA] }).map((team) => team.id)).toEqual(['team-tilde', 'team-lena'])
    expect(basketTeamsOf({ team: TILDE }).map((team) => team.id)).toEqual(['team-tilde'])
    expect(basketTeamsOf({ team: TILDE, teams: [] }).map((team) => team.id)).toEqual(['team-tilde'])
    expect(basketTeamsOf({ team: null })).toEqual([])
  })

  it('the floor\'s Board card (the team leader\'s PC column): both marks; a split basket one', () => {
    const dept = { ...PATCH, nameI18n: null }
    const card = (extra: Partial<FloorBoardCard>): FloorBoardCard => ({ bundleId: 'bundle-1', code: 'BN-NZ-0385-1', picture: null, customerCode: 'SEED-C1', customer: { code: 'SEED-C1' }, step: { operationId: 'op-3', department: dept }, state: 'WAITING', flags: { first: false, late: false, problem: null }, team: TILDE, worker: null, ...extra })
    const board = floorBoardSchema.parse({ columns: [{ department: dept, baskets: [card({ teams: [TILDE, LENA] })] }], readyToShip: [] })
    const html = draw(createElement(FloorBoardView, { model: { leader: true, scope: 'floor', chip: 'dept-3', board, state: 'ready', online: true, readAt: 0 }, onAction: () => undefined }))
    const part = html.slice(html.indexOf('fw-fb-bcard'))
    expect(part).toContain('Team Tilde')
    expect(part).toContain('Team Lena')
    const split = draw(createElement(FloorBoardView, { model: { leader: true, scope: 'floor', chip: 'dept-3', board: floorBoardSchema.parse({ columns: [{ department: dept, baskets: [card({ teams: [TILDE] })] }], readyToShip: [] }), state: 'ready', online: true, readAt: 0 }, onAction: () => undefined }))
    expect(split.slice(split.indexOf('fw-fb-bcard'))).not.toContain('Team Lena')
  })

  it('the office\'s Baskets board card: both marks (an older answer without `teams` keeps its one)', () => {
    const one = officeBoardSchema.parse({ columns: [], readyToShip: [officeCard({ team: TILDE, teams: [TILDE, LENA] })] }).readyToShip[0]!
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['production-baskets']) }, createElement(OfficeBasketCard, { card: one, ready: false, onOpen: () => undefined })))
    expect(html).toContain('Team Tilde')
    expect(html).toContain('Team Lena')
    const older = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['production-baskets']) }, createElement(OfficeBasketCard, { card: officeCard({ team: TILDE }), ready: false, onOpen: () => undefined })))
    expect(older).toContain('Team Tilde')
    expect(older).not.toContain('Team Lena')
  })
})
