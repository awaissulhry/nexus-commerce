import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../lib/api/client'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import { LOCALES } from '../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor, URDU } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { readDepartments } from '../lib/department/use-departments'
import { basketHomeSchema, type BasketTeam, type ForYouItem } from './basket/api'
import { unseenForYou } from './basket/home/seen'
import { ForYouList } from './basket/home/view/ForYouList'
import { AskedLine } from './basket/help/view/AskedLine'
import { QUALITY, STITCHING } from './basket/fixtures'
import { basketNameOf, deptOf, homeOf } from './basket/model'
import { piecesOfBasket, READY_KEY } from './basket/steps/model'
import { StepsBody, type StepsWindowModel } from './basket/steps/view/StepsWindowView'
import { firstNameOf, UndoBar, undoFloatWords } from './basket/undo/view/UndoBar'
import { givePeopleOf } from './leader/give'
import { leaderForYouOf } from './leader/model'
import { keptDayOf, wantMyDay } from './me/api'
import { leaderShownOf } from './me/model'
import { myRecordOf } from './me/record'
import { MeView, type MeModel } from './me/view/MeView'

/**
 * owr-s5-19 — the floor's last look differences (look/S5.md rows named per block). Written, run at the end (Owner rule "checks only at
 * the end"). Made-up codes and names only.
 */

const FLOOR = fileURLToPath(new URL('./', import.meta.url))
const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

function filesUnder(folder: string, test: (name: string) => boolean): string[] {
  const out: string[] = []
  for (const name of readdirSync(folder)) {
    const path = join(folder, name)
    if (statSync(path).isDirectory()) out.push(...filesUnder(path, test))
    else if (test(name)) out.push(path)
  }
  return out
}

const CODE = 'BN-NZ-0001J2-2'
const draw = (element: ReactElement, namespaces: readonly string[] = ['floor', 'floor-basket']) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [...namespaces]) }, element))

describe('step 2 — a floor window names the basket by its NAME, never its card code (W-14 (t), W-98 (t), W-6, W-97 (1))', () => {
  it('the name is "B-" and the running part of the card code (the print\'s rule)', () => {
    expect(basketNameOf(CODE)).toBe('B-0001J2')
  })

  it('the Steps window: "Steps · B-0001J2" for one basket (its route editor too); an order keeps its number', () => {
    const steps = src('./basket/steps/StepsWindow.tsx')
    expect(steps).toContain("tb('steps.title', { code: basketNameOf(one.basket.code) })")
    expect(steps).toContain("tb('steps.title', { code: basketNameOf(target.code) })")
    expect(steps).toContain("tb('route.titleOf', { code: one ? basketNameOf(one.basket.code) : orderWord })")
    expect(steps).toContain("tb('steps.title', { code: orderWord })")
    expect(steps).not.toContain("{ code: one.basket.code }")
  })

  it('the Problem and Ask window: "Problem · B-0001J2", the name beside the picture, "Already told for B-…"', () => {
    const help = src('./basket/help/view/HelpWindowView.tsx')
    expect(help).toContain('const name = basketNameOf(model.basket.code)')
    expect(help).toContain("t(ask ? 'ask.title' : 'problem.title', { code: name })")
    expect(help).toContain('<bdi className="fw-h2-code">{name}</bdi>')
    expect(help).toContain("t('window.already', { code: basketNameOf(step.basketCode) })")
  })

  it('Give to…: each person\'s baskets by their names ("B-0001J2", not the card code); a free person holds none', () => {
    const team = {
      team: null,
      orders: [],
      people: [
        { key: 'w-1', name: 'Petra Printer', holds: { bundleId: 'bnd-1', code: CODE } },
        { key: 'w-2', name: 'Omar Operator', holds: { bundleId: 'bnd-2', code: 'SEED-BN-0002' } },
        { key: 'w-3', name: 'Stan Stitcher', holds: null },
      ],
    } as unknown as BasketTeam
    // S5 N25 (pin moved): the people as the shared part reads them — the codes worked on and given, the short name; the chips draw the name.
    expect(givePeopleOf(team, CODE, null).map(({ key, label, current, working, free }) => ({ key, label, current, working: working.map((one) => one.code), free }))).toEqual([
      { key: 'w-1', label: 'Petra', current: true, working: [CODE], free: false },
      { key: 'w-2', label: 'Omar', current: false, working: ['SEED-BN-0002'], free: false },
      { key: 'w-3', label: 'Stan', current: false, working: [], free: true },
    ])
    expect(src('./leader/view/parts.tsx')).toContain('<bdi>{basketNameOf(one.code)}</bdi>')
    expect(src('./leader/view/parts.tsx')).toContain('<bdi>{basketNameOf(code)}</bdi>')
    // On the narrowest phones the row keeps the name: a 10 px gap and 16 px words (P q-floor.css:74).
    expect(src('./leader/leader.css')).toContain('@media (max-width: 379px) {\n  .fw-ld-who-row > .nds-floor-btn-label {\n    gap: var(--nds-space-10);\n  }\n  .fw-ld-who-name {\n    font-size: 16px;\n  }\n}')
  })

  it('the other basket windows and hints say the name too: Notes, Photo, the problem\'s photo and voice, Show the place, the step bar, the board\'s step', () => {
    expect(src('./basket/notes/NotesTile.tsx')).toContain("t('notes.title', { code: basketNameOf(read.basket.code) })")
    expect(src('./basket/photo/PhotoTile.tsx').match(/t\('photo\.title', \{ code: basketNameOf\(read\.basket\.code\) \}\)/g)).toHaveLength(2)
    expect(src('./basket/help/ProblemCard.tsx')).toContain("{ code: basketNameOf(read.basket.code) }")
    expect(src('./basket/help/view/SpotWindow.tsx')).toContain("t('spot.title', { code: basketNameOf(basketCode) })")
    expect(src('./basket/page/view/BasketPageView.tsx')).toContain('<StepBar bar={bar} code={name}')
    expect(src('./board/view/BoardView.tsx')).toContain("tb('stepBar.changeLabel', { code: basketNameOf(card.code) })")
  })

  // Kept: a cutting tablet's bundle tickets (tasks/bundles: "Void ticket BN-…") name the printed ticket by its code — no basket screen.
  it('a sweep: no basket screen (basket, leader, board) puts a basket\'s card code into a window\'s title or a hint any more', () => {
    const raw = /\{ code: (?:read\.basket\.code|model\.basket\.code|one\.basket\.code|basketCode|target\.code|card\.code|step\.basketCode) \}/
    const found = ['basket', 'leader', 'board']
      .flatMap((folder) => filesUnder(join(FLOOR, folder), (name) => name.endsWith('.tsx') && !name.includes('.test.')))
      .filter((file) => raw.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(FLOOR.length))
    expect(found).toEqual([])
  })
})

describe('step 3 — the Undo bar after a give: the letters and the first name of who had it → who has it (W-97 (2), S5-13 (2))', () => {
  const give = { kind: 'give' as const, code: CODE, from: 'Omar Operator', to: 'Petra Printer', assignment: { id: 'a-1', version: 1 }, backTo: 'w-1' }

  it('each person as the floor\'s person mark (P fundoBar: pFace + the first name), no person icon, no whole name', () => {
    const html = draw(createElement(UndoBar, { model: { entry: give, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(html.match(/class="fw-rw-who"/g)).toHaveLength(2)
    expect(html).toContain('>OO<')
    expect(html).toContain('>PP<')
    expect(html).toContain('<bdi>Omar</bdi>')
    expect(html).toContain('<bdi>Petra</bdi>')
    expect(html.indexOf('<bdi>Omar</bdi>')).toBeLessThan(html.indexOf('<bdi>Petra</bdi>'))
    expect(html).not.toContain('lucide-user-round')
    expect(html).not.toContain('Petra Printer')
    // the basket by its name, as before
    expect(html).toContain('>B-0001J2<')
  })

  it('nobody held it before: only who has it now', () => {
    const html = draw(createElement(UndoBar, { model: { entry: { ...give, from: null, backTo: null }, busy: false, said: null }, onUndo: () => undefined, onClose: () => undefined }))
    expect(html.match(/class="fw-rw-who"/g)).toHaveLength(1)
    expect(html).toContain('<bdi>Petra</bdi>')
  })

  it('basket.css: the two people on ONE line, a long first name cut with an ellipsis; the old person-icon rules are gone', () => {
    const css = src('./basket/basket.css')
    expect(css).toContain('.fw-bk-undo-way:has(> .fw-rw-who) {\n  flex-wrap: nowrap;\n}')
    expect(css).toContain('.fw-bk-undo-way > .fw-rw-who > bdi {\n  min-width: 0;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  white-space: nowrap;\n}')
    // The old person-icon rules (`.fw-bk-undo-p {`, `> bdi`, `> svg`) are gone; `.fw-bk-undo-pic` (the basket's picture) stays.
    expect(css).not.toMatch(/\.fw-bk-undo-p[\s{>]/)
  })
})

describe('step 4 — "Another team for an order" wears the prototype\'s swap icon, arrow-right-left (W-76 (1))', () => {
  it('TeamAskWindowView draws ArrowRightLeft for the swap need (P index.html i-swap), not ArrowLeftRight', () => {
    const view = src('./leader/view/TeamAskWindowView.tsx')
    expect(view).toContain('swap: <ArrowRightLeft />')
    expect(view).not.toContain('ArrowLeftRight')
    expect(src('./leader/team-card.ts')).toContain("{ kind: 'TEAM', key: 'needTeam', icon: 'swap' }")
  })
})

describe('step 5 — Me: My day keeps its numbers offline, My record\'s line as the prototype, no leader chip of herself (W-84 (2) (3), F6, F7)', () => {
  const me: MeModel = {
    name: 'Tilde Lead',
    role: 'WORKER',
    profile: { team: { id: 't-1', name: 'Team Tilde' }, leader: { name: 'Tilde Lead', self: false }, departments: [], floorLocales: ['en'] },
    state: 'ready',
    departments: [],
    department: null,
    languageName: 'English',
    settings: { large: false, sound: true },
    record: [],
    locale: 'en',
    jobs: [],
  }
  const drawMe = (model: MeModel) =>
    renderToString(createElement(FloorWordsProvider, { locale: 'en' }, createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-help2']) }, createElement(MeView, { model, onAction: () => undefined }))))

  it('(a) the numbers read last for this person stay on the phone (page memory), never another person\'s; a failed read keeps nothing new', async () => {
    const answering = (counts: { started: number; done: number; problems: number } | null) => ({ get: async (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) => options.schema.parse({ counts }) }) as unknown as ApiClient
    const failing = { get: async () => Promise.reject(new TypeError('Failed to fetch')) } as unknown as ApiClient
    expect(keptDayOf(null)).toBeNull()
    expect((await wantMyDay(answering({ started: 0, done: 0, problems: 0 }), 'w-omar')).ok).toBe(true)
    expect(keptDayOf('w-omar')).toEqual({ started: 0, done: 0, problems: 0 })
    expect(keptDayOf('w-tilde')).toBeNull()
    expect((await wantMyDay(failing, 'w-omar')).ok).toBe(false)
    expect(keptDayOf('w-omar')).toEqual({ started: 0, done: 0, problems: 0 })
    // Me starts from it and reads it again through the kept read (online only).
    const container = src('./me/Me.tsx')
    expect(container).toContain('useState<MyDayCounts | null>(() => keptDayOf(person))')
    expect(container).toContain('void wantMyDay(api, person).then(')
    // the zeros it read are drawn ("0 Started · 0 Done · 0 Problems"), as P keeps them with no network
    const html = drawMe({ ...me, day: keptDayOf('w-omar') })
    expect(html.match(/class="fw-me-daynum">0</g)).toHaveLength(3)
  })

  it('(b) a pause: the basket\'s picture part (its shirt mark: the phone keeps no picture) · "Paused B-0001J2" · "Working → Paused" · the tick', () => {
    const rows = myRecordOf(
      [{ clientEventId: 'e-1', kind: 'production.scan.pause', payload: { code: CODE, workOrderOperationId: 'op-1' }, occurredAt: '2026-11-30T09:15:00.000Z', workerId: 'w-1', state: 'waiting', refusal: null }],
      'w-1',
    )
    expect(rows[0]).toMatchObject({ what: 'paused', from: 'working', to: 'paused', code: CODE })
    const html = drawMe({ ...me, record: rows })
    const line = html.slice(html.indexOf('class="fw-me-logi"'))
    expect(line).toContain('class="fw-me-logpic"')
    expect(line).toContain('lucide-shirt')
    expect(line).not.toContain('lucide-history')
    expect(line).toContain('<bdi class="fw-me-logcode">B-0001J2</bdi>')
    expect(line).not.toContain(CODE)
    const order = ['Paused', 'B-0001J2', 'fw-me-logfrom', 'Working', 'lucide-arrow-right', 'Paused', 'Saved here'].reduce<number[]>((at, word) => [...at, line.indexOf(word, (at[at.length - 1] ?? -1) + 1)], [])
    expect(order.every((at) => at >= 0)).toBe(true)
  })

  it('(b) a line of no basket keeps the history mark (a team\'s ask: the hand); a Done says only where it went', () => {
    const rows = myRecordOf(
      [
        { clientEventId: 'e-2', kind: 'floor.suggestion', payload: { kind: 'IDEA', withName: true }, occurredAt: '2026-11-30T09:10:00.000Z', workerId: 'w-1', state: 'recorded', refusal: null },
        { clientEventId: 'e-3', kind: 'production.scan.report', payload: { code: CODE, workOrderOperationId: 'op-1', good: 1 }, occurredAt: '2026-11-30T09:20:00.000Z', workerId: 'w-1', state: 'recorded', refusal: null },
      ],
      'w-1',
    )
    const html = drawMe({ ...me, record: rows })
    const record = html.slice(html.indexOf('id="fw-me-record"'))
    expect(record.match(/class="fw-me-logic"/g)).toHaveLength(1)
    expect(record).toContain('lucide-history')
    expect(record.match(/class="fw-me-logfrom"/g)).toBeNull()
  })

  it('(b) the words: "Paused" and "Waiting" in en, it and Urdu (P/floor.js LOGW, P/core.js W)', () => {
    for (const locale of LOCALES) {
      expect(CATALOGUE[locale]['floor-help2']!['me.rec.what.paused'], locale).toBeTruthy()
      expect(CATALOGUE[locale]['floor-help2']!['me.rec.to.waiting'], locale).toBeTruthy()
    }
    expect(CATALOGUE.it['floor-help2']!['me.rec.what.paused']).toBe('In pausa')
    expect(CATALOGUE.it['floor-help2']!['me.rec.to.waiting']).toBe('In attesa')
    expect(URDU['floor-help2']!['me.rec.what.paused']).toBe('رکا ہوا')
    expect(URDU['floor-help2']!['me.rec.to.waiting']).toBe('انتظار')
  })

  // owr-s5-20 step 8 (look F7): moved to the new truth — by identity (the profile's `self`), never by role and name.
  it('(c) a team leader\'s own Me has no "Team leader: <herself>"; a worker\'s Me names her leader; another leader\'s name stays', () => {
    const own = { ...me, role: 'LEADER' as const, profile: { ...me.profile!, leader: { name: 'Tilde Lead', self: true } } }
    expect(leaderShownOf(own)).toBeNull()
    expect(leaderShownOf(me)).toBe('Tilde Lead')
    const omar: MeModel = { ...me, name: 'Omar Operator' }
    const petra: MeModel = { ...me, role: 'LEADER', name: 'Petra Printer' }
    expect(leaderShownOf(omar)).toBe('Tilde Lead')
    expect(leaderShownOf(petra)).toBe('Tilde Lead')
    expect(leaderShownOf({ ...me, profile: { ...me.profile!, leader: { name: null, self: false } } })).toBeNull()
    expect(drawMe(own)).not.toContain('Team leader: Tilde Lead')
    const ownHtml = drawMe(own)
    expect(ownHtml).toContain('Team Tilde')
    expect(drawMe({ ...me, name: 'Omar Operator' })).toContain('Team leader: Tilde Lead')
  })
})

describe('step 6 — Steps › Choose: each row the basket\'s picture, its name in bold, "label · n pieces"; the step that holds the chosen filled (W-94)', () => {
  const stitching = deptOf(STITCHING, 'en')!
  const quality = deptOf(QUALITY, 'en')!
  const model = (ids: readonly string[]): StepsWindowModel => ({
    open: true,
    title: 'Steps · SO-2026-0002',
    head: null,
    state: 'ready',
    mode: 'steps',
    one: null,
    many: {
      rows: [
        { key: 'dept-4', dept: stitching, name: 'Stitching', here: ids.includes('bnd-1') ? 1 : 0 },
        { key: 'dept-5', dept: quality, name: 'Quality', here: ids.includes('bnd-2') ? 1 : 0 },
        { key: READY_KEY, dept: null, name: '', here: 0 },
      ],
      baskets: [
        { bundleId: 'bnd-1', code: CODE, here: stitching, chosen: ids.includes('bnd-1'), label: 'Knee sliders', pieces: 40, picture: null, held: null },
        { bundleId: 'bnd-2', code: 'BN-NZ-0001J3-7', here: quality, chosen: ids.includes('bnd-2'), label: 'Race suit No. 19', pieces: null, picture: null, held: null },
      ],
      choice: { mode: 'chosen', ids },
      at: [
        { id: 'dept-4', dept: stitching, count: 1 },
        { id: 'dept-5', dept: quality, count: 1 },
      ],
      chosen: ids.length,
    },
    leader: true,
    canRoute: false,
    whyTo: null,
    route: null,
    said: null,
    done: [],
    busy: false,
  })

  it('(1) a Choose row: the picture part (no picture: the shirt mark), the NAME in bold, "Knee sliders · 40 pieces" under it, the chip, the tick', () => {
    const html = draw(createElement(StepsBody, { model: model(['bnd-1']), onAction: () => undefined }))
    const who = html.slice(html.indexOf('fw-bk-who'), html.indexOf('</div>', html.indexOf('fw-bk-who')))
    expect(who.match(/class="fw-bk-wrow-pic"/g)).toHaveLength(2)
    expect(who).toContain('lucide-shirt')
    expect(who).toContain('<span class="fw-bk-wrow-t"><bdi class="fw-bk-code">B-0001J2</bdi>')
    expect(who).toContain('Knee sliders')
    expect(who).toContain('· </span>40 pieces')
    // one garment: what it is, no pieces
    expect(who).toContain('Race suit No. 19')
    expect(who.match(/pieces/g)).toHaveLength(1)
    expect(who).not.toContain(CODE)
    const order = ['fw-bk-wrow-pic', 'B-0001J2', 'Knee sliders', 'fw-bk-chip', 'fw-bk-tk'].map((word) => who.indexOf(word))
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('(1) the pieces as the basket page says them: more than one garment, or small parts; one garment: none', () => {
    expect(piecesOfBasket({ quantity: 40, smallParts: false })).toBe(40)
    expect(piecesOfBasket({ quantity: 1, smallParts: true })).toBe(1)
    expect(piecesOfBasket({ quantity: 1, smallParts: false })).toBeNull()
    expect(src('./basket/steps/StepsWindow.tsx')).toContain('label: view.basket.words.label, pieces: piecesOfBasket(view.basket), picture: view.picture')
  })

  it('(2) the step where ALL the chosen baskets are is filled in its department\'s colour, "1 here", no button; the others stay buttons', () => {
    const html = draw(createElement(StepsBody, { model: model(['bnd-1']), onAction: () => undefined }))
    const rows = html.slice(html.lastIndexOf('fw-bk-srows'))
    expect(rows).toMatch(/<li class="fw-bk-srow is-now fw-dept-tone-[a-z]+" aria-current="step">/)
    const filled = rows.slice(rows.indexOf('is-now'), rows.indexOf('</li>', rows.indexOf('is-now')))
    expect(filled).toContain('Stitching')
    expect(filled).toContain('1 here')
    expect(filled).not.toContain('<button')
    expect(rows.match(/<button type="button" class="fw-bk-srow/g)).toHaveLength(2)
  })

  it('(2) chosen at two steps: no step holds them all, none is filled; none chosen: none filled', () => {
    expect(draw(createElement(StepsBody, { model: model(['bnd-1', 'bnd-2']), onAction: () => undefined }))).not.toContain('fw-bk-srow is-now')
    expect(draw(createElement(StepsBody, { model: model([]), onAction: () => undefined }))).not.toContain('fw-bk-srow is-now')
  })
})

/**
 * step 9 (look row W-4 (2) (8)) — no code change; the findings, pinned so they hold (see build/notes/owr-s5-19.md):
 * (2) the department data HAS a sort order, `Department.seq` ("its place in the lists and the route builder"), the server orders by it
 *     and S4's read keeps it (lib/department/use-departments readDepartments); the department window draws the departments as read (no
 *     sort of its own). The window shows 1 … 9 because the seed gives seq = number (packages/factory-db/seed/product.ts); the prototype's
 *     turn order (7 Design · 1 Pattern · 2 Cutting · 8 Molding · 3 Patch & print · 4 Stitching · 9 Assembly · 5 Quality · 6 Packing) is
 *     that data's, not the window's.
 * (8) the station step stays: a phone's help call goes to the station of its pick (FloorSession.stationId; the server's
 *     calls/station.ts refuses NO_STATION without one), so a department with several stations at the site asks which one once.
 *     owr-s5-42 (full list row 6, pin moved to the new truth): the server takes the station of the team's line, so the window asks
 *     only when the server answers `choose` (several or none on the team's line, no team, no line) — the ONE reading of the answer
 *     (basket/help/model pickOutcome), never when it took the station (look-owr-s5-42.vitest).
 */
describe('step 9 — the department window follows the departments\' own order (seq); the station step stays where the team\'s line cannot pick (W-4 (2) (8))', () => {
  it('(2) the read keeps the server\'s `seq` order, so the window shows the turn order as soon as the data says it', async () => {
    const row = (number: number, seq: number, name: string) => ({ id: `d-${number}`, number, seq, name, shortName: name, tone: 'slate', icon: 'circle' })
    const api = {
      get: async (_path: string, options: { schema: { parse: (value: unknown) => unknown } }) =>
        options.schema.parse({ departments: [row(1, 2, 'Pattern'), row(2, 3, 'Cutting'), row(7, 1, 'Design'), row(8, 4, 'Molding'), row(3, 5, 'Patch & print')] }),
    } as unknown as ApiClient
    expect((await readDepartments(api)).map((one) => one.number)).toEqual([7, 1, 2, 8, 3])
  })

  it('(2) the window draws the departments as read (no sort of its own); (8) it asks the station only when the server answers choose', () => {
    const pick = src('./basket/home/view/DepartmentPick.tsx')
    expect(pick).toContain('{model.departments.map((dept) => {')
    expect(pick).not.toMatch(/departments\]?\.?(?:sort|toSorted)\(/)
    expect(pick).toContain("tb('dept.chooseStation')")
    const hook = src('./frame/phone-head.ts')
    expect(hook).toContain('departments: departments.filter((dept) => Boolean(dept.id) && !dept.closed)')
    // owr-s5-42: moved from `if (!station && names.length > 1) …` — the same second step, read through the ONE outcome of the answer.
    expect(hook).toContain('const outcome = pickOutcome(answer.value)')
    expect(hook).toContain("if (outcome.kind === 'choose') return setPick({ open: true, stations: outcome.stations, problem: null, busy: false, departmentId })")
    expect(hook).not.toContain('names.length > 1')
  })
})

describe('step 11 — after an ask, the short floating line "Asked. You see here when it is done." (W-19 (2), W-21 (2))', () => {
  const drawLine = (at: number | null) => draw(createElement(AskedLine, { at }), ['floor', 'floor-help2'])

  it('the floor\'s one floating line says it while it stands (P/app.js:220 fask); nothing before an ask', () => {
    const html = drawLine(Date.now())
    expect(html).toContain('class="fw-float" role="status"')
    expect(html).toContain('Asked. You see here when it is done.')
    expect(drawLine(null)).toBe('')
    expect(drawLine(Date.now() - 10_000)).toBe('')
  })

  it('the words in en, it and Urdu (P W.asked)', () => {
    expect(CATALOGUE.en['floor-help2']!['ask.asked']).toBe('Asked. You see here when it is done.')
    expect(CATALOGUE.it['floor-help2']!['ask.asked']).toBe('Chiesto. Qui vedi quando è fatto.')
    expect(URDU['floor-help2']!['ask.asked']).toBe('پوچھا گیا')
  })

  it('the Ask window says it when its ask went (and closes, as before); the locked basket\'s one-tap ask says it too', () => {
    const window = src('./basket/help/HelpWindow.tsx')
    expect(window).toContain("if (group === 'ASK' || (group === 'ALL' && isAskCode(code))) setAskedAt(Date.now())")
    expect(window).toContain("{group === 'ASK' ? <AskedLine at={askedAt} /> : null}")
    const page = src('./basket/page/BasketPage.tsx')
    expect(page).toContain('setAccessAskedAt(Date.now())')
    expect(page).toContain('accessAskedAt,')
    expect(src('./basket/page/view/BasketPageView.tsx')).toContain('<AskedLine at={model.accessAskedAt ?? null} />')
  })
})

describe('step 12 — For you: every card of a basket wears its picture (the shirt mark when none); a design got here leaves (W-82, W-19 (3), W-21 (3))', () => {
  const item = (kind: ForYouItem['kind'], code: string | null, at: string, extra: Partial<ForYouItem> = {}): ForYouItem => ({ kind, bundleId: code ? `bnd-${code}` : null, code, words: '', at, ...extra })
  const design = item('CHANGED_DESIGN', CODE, '2026-11-30T08:00:00.000Z', { words: 'The chest logo is 2 cm bigger.', noteId: 'note-1' })
  const answer = item('ANSWER', 'BN-NZ-0001J3-7', '2026-11-30T08:05:00.000Z')
  const handover = item('HANDOVER', null, '2026-11-30T06:00:00.000Z', { words: 'Needle 3 is slow.' })

  it('(a) a line of a basket with no picture: the picture part\'s shirt mark at 56 px, never the kind\'s mark; a handover note keeps its icon', () => {
    const html = draw(createElement(ForYouList, { items: [design, answer, handover], onOpen: () => undefined }), ['floor', 'floor-basket', 'floor-help2'])
    expect(html.match(/fw-rpic-line-large/g)?.length).toBe(2)
    expect(html.match(/lucide-shirt/g)?.length).toBe(2)
    expect(html).not.toContain('lucide-image')
    expect(html).not.toContain('lucide-message-square')
    expect(html).toContain('lucide-history')
  })

  it('(a) a line whose picture the page knows keeps it (the host\'s 56 px picture)', () => {
    const html = draw(createElement(ForYouList, { items: [design], onOpen: () => undefined, pictureOf: () => createElement('img', { alt: '', src: 'https://example.com/b.png' }) }), ['floor', 'floor-basket', 'floor-help2'])
    expect(html).toContain('https://example.com/b.png')
    expect(html).not.toContain('lucide-shirt')
  })

  it('(b) "The design changed" leaves For you once "Got it" was tapped for its note on this device (P chgOpen); other lines stay', () => {
    expect(unseenForYou([design, answer, handover], [], ['note-1'])).toEqual([answer, handover])
    expect(unseenForYou([design, answer], [], ['note-2'])).toEqual([design, answer])
    expect(unseenForYou([{ ...design, noteId: null }], [], ['note-1'])).toHaveLength(1)
    // An ANSWER line is never hidden by a Got it mark (only by being opened, as before).
    expect(unseenForYou([{ ...answer, noteId: 'note-1' }], [], ['note-1'])).toHaveLength(1)
    // the worker's home and the leader's alike
    const home = basketHomeSchema.parse({ department: null, forYou: [design, answer], here: [], comingNext: [] })
    expect(homeOf(home, [], ['note-1']).forYou).toEqual([answer])
    expect(leaderForYouOf({ forYou: [design, answer] }, [], ['note-1'])).toEqual([answer])
    // the read keeps the line's note id
    expect(home.forYou[0]!.noteId).toBe('note-1')
  })

  it('(b) the homes pass this device\'s Got it marks (never sent: tasks/mywork/order-change-seen)', () => {
    // pin moved (fix round 21 Dec, FR-5 R3 #12): the home draws its lists with this person's own kept acts (kept.ts keptHomeWith).
    expect(src('./basket/home/BasketHome.tsx')).toContain('homeOf(kept.home, seen, gotItHere())')
    expect(src('./leader/LeaderHome.tsx')).toContain('leaderForYouOf(team, seen, gotItHere())')
  })
})

/**
 * step 13 (look row W-82 (3); P/office.js:172 the floor's design window: "Design page · Race suit 1", body designSheetHTML, a plain
 * Close). (a) + (b) built; (c) — the design sheet as its body (Front · Back, Measurements (cm), Details) — needs a floor read that does
 * not exist (the styles' reads are the office's: product.styles.view): left to the lead's pick, see build/notes/owr-s5-19.md.
 */
describe('step 13 — the design window: "Design page · <what the basket is>", its Close a plain button (W-82 (3))', () => {
  it('(a) the title names what the basket is; none known: "Design page" alone; the words in en, it and Urdu', () => {
    expect(src('./basket/page/view/BasketPageView.tsx')).toContain("const designTitle = view.basket.words.label ? tb(ofProduct ? 'page.productTitle' : 'page.designTitle', { name: view.basket.words.label }) : designWord")
    expect(CATALOGUE.en['floor-basket']!['page.designTitle']).toBe('Design page · {name}')
    expect(CATALOGUE.it['floor-basket']!['page.designTitle']).toBe('Pagina del disegno · {name}')
    expect(URDU['floor-basket']!['page.designTitle']).toBe('ڈیزائن کا صفحہ · {name}')
  })

  // Pin moved (owr-s5-20 steps 7 + 15, to the new truth): the design window is the basket's design sheet (basket/design), its ONE
  // Close the plain (secondary) button; the instructions screen's window foot is gone. owr-s5-24 step 5 (W-82 (3d)): that Close has
  // no icon and is no action bar any more — the DS foot holds the one plain button.
  it('(b) Close alone is the plain (secondary) button', () => {
    const design = src('./basket/design/view/DesignWindowView.tsx')
    expect(design).toContain('<FloorButton size="sm" variant="secondary" className="fw-bdesign-close" onClick={() => onAction({ type: \'close\' })}>')
    expect(design).not.toContain('FloorActionBar')
    expect(src('./tasks/instructions/view/InstructionsView.tsx')).not.toContain('windowActions')
  })
})

describe('step 14 — the give\'s floating line names who has it by the FIRST name (P/fplus.js:229)', () => {
  it('"B-0001J2 → Petra" — never the whole name; one word stays as it is', () => {
    const tb = createTranslator('en', messagesFor('en', ['floor-basket'])['floor-basket']!)
    expect(undoFloatWords({ kind: 'give', code: CODE, from: 'Omar Operator', to: 'Petra Printer', assignment: { id: 'a-1', version: 1 }, backTo: 'w-1' }, tb)).toBe('B-0001J2 → Petra')
    expect(firstNameOf('  Petra   Printer ')).toBe('Petra')
    expect(firstNameOf('Tilde')).toBe('Tilde')
  })
})
