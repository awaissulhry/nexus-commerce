import { readFileSync } from 'node:fs'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../../lib/api/errors'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import type { FloorLocale } from '../../../lib/i18n/locales'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { handPersonOf } from '../../../lib/team-hand/model'
import { basketTeamSchema, type BasketTeam } from '../../basket/api'
import { basketHome, STITCHING } from '../../basket/fixtures'
import { taskProblemOf } from '../../tasks/shared/task-api'
import { keepTeam, keptTeamOf } from '../kept'
import { isGiven, keeps, numbersOf, rowLookOf } from '../model'
import { GiveWindowView } from '../view/GiveWindowView'
import { LeadRow, PersonChips } from '../view/parts'
import { ForPersonView, type ForPersonModel } from './view/ForPersonView'
import { PersonSheetView, type PersonSheetModel } from './view/PersonSheetView'
import { personWarningsOf } from './warnings'

/**
 * S5 N25 N27 (owner round 2026-12-17; pictures floor-team, floor-person, floor-donefor, floor-baskets) — the person window on the team
 * leader's phone: what it draws, what is held and why, its warnings, the kept team read; the Given rows. Made-up people and baskets.
 */

vi.mock('../../../lib/i18n/ds-parts', async (original) => ({
  ...(await original<typeof import('../../../lib/i18n/ds-parts')>()),
  Modal: ({ open, title, subtitle, children }: { readonly open: boolean; readonly title: ReactNode; readonly subtitle?: ReactNode; readonly children: ReactNode }) => (open ? createElement('section', { 'data-window': 'open' }, createElement('h2', null, title), createElement('p', null, subtitle), children) : null),
}))

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const NAMESPACES = ['floor', 'floor-basket', 'floor-board', 'floor-tasks', 'hand-acts', 'reason-kit', 'ds-words']
const draw = (element: ReactElement, locale: FloorLocale = 'en') =>
  renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, NAMESPACES), children: element }) }))
const LOCALES3: readonly FloorLocale[] = ['en', 'it', 'ur']

const base = basketHome().here[0]!
const give = (name: string, id: string) => ({ name, mine: false, assignmentId: id, version: 1, wholeStep: false, at: '2026-12-17T09:02:00.000Z', by: 'Tilde Lead' })
const row = (code: string, extra: object = {}) => ({ ...base, bundleId: `bnd-${code}`, code, state: 'WAITING', label: 'Knee slider', pieces: 40, worker: null, step: { operationId: 'op-8', department: STITCHING }, flags: { first: false, late: false, problem: false }, givenTo: null, ...extra })
const TEAM: BasketTeam = basketTeamSchema.parse({
  team: { id: 'team-1', name: 'Team Tilde', picture: null },
  numbers: { working: 1, given: 2, waiting: 1, late: 0, problem: 0 },
  forYou: [],
  orders: [{ salesOrderId: 'so-1', customerCode: 'SEED-C1', picture: null, baskets: [row('SEED-BN-0000CH', { givenTo: give('Omar One', 'as-1') }), row('SEED-BN-0000CJ', { givenTo: give('Omar One', 'as-2') }), row('SEED-BN-0000CK', { state: 'WORKING' }), row('SEED-BN-0000CL')] }],
  people: [
    { key: 'w-1', name: 'Petra Printer', holds: { bundleId: 'bnd-SEED-BN-0000CK', code: 'SEED-BN-0000CK' }, working: ['SEED-BN-0000CK'], given: [], signedIn: true, signedInAt: null },
    { key: 'w-2', name: 'Omar One', holds: null, working: [], given: ['SEED-BN-0000CH', 'SEED-BN-0000CJ'], signedIn: true, signedInAt: '2026-12-17T06:58:00.000Z' },
    { key: 'w-4', name: 'Wasim Away', holds: null, working: [], given: [], signedIn: false, signedInAt: null },
  ],
  missing: 0,
  doneToday: 0,
  handover: null,
})
const personOf = (key: string, me: string | null = null) => handPersonOf(TEAM, key, me)!
const sheet = (extra: Partial<PersonSheetModel> = {}): PersonSheetModel => ({ open: true, person: personOf('w-2'), basket: 'bnd-SEED-BN-0000CH', online: true, busy: false, said: null, locale: 'en', readAt: 0, ...extra })
const drawSheet = (extra: Partial<PersonSheetModel> = {}, locale: FloorLocale = 'en') => draw(createElement(PersonSheetView, { model: sheet(extra), onAction: () => undefined }), locale)
const entry = (extra: Partial<ForPersonModel> = {}): ForPersonModel => ({ open: true, act: 'done', name: 'Omar', basket: personOf('w-2').baskets[0]!, good: 40, reason: 'forgot', note: '', online: true, busy: false, said: null, locale: 'en', ...extra })
const drawFor = (extra: Partial<ForPersonModel> = {}, locale: FloorLocale = 'en') => draw(createElement(ForPersonView, { model: entry(extra), onAction: () => undefined }), locale)
/** The button with these words, as drawn. */
const buttonOf = (html: string, words: string): string => html.split('<button').find((part) => part.includes(words)) ?? ''

describe('S5 N25 — the person window (picture floor-person)', () => {
  it('the head, each basket by its name with who gave it and when, the open one with its four acts, Take back all, Give more, the foot', () => {
    const html = drawSheet()
    for (const words of ['Omar', 'Team Tilde · signed in 07:58', 'Has now · tap a basket', 'B-0000CH', 'B-0000CJ', 'Given by Tilde 10:02 · not started', 'Start for Omar', 'Done for Omar', 'Give to another…', 'Take back', 'Take back all 2', 'Taking a basket back does not stop the work the person has open on it.', 'Give more', 'A basket…', 'A whole order…', 'Every act is kept for the office', 'Close']) expect(html, words).toContain(words)
    // never the card's code (the made-up ids of this test name it too)
    expect(html.replace(/fw-ld-pw-bnd-SEED-BN-\w+/g, '')).not.toContain('SEED-BN')
    expect(html.match(/fw-ld-pw-acts/g)).toHaveLength(1)
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1)
    expect(html).not.toContain('aria-disabled')
  })

  it('an act that cannot be done keeps its place, held, with the reason under the buttons', () => {
    const working = drawSheet({ person: personOf('w-1'), basket: 'bnd-SEED-BN-0000CK' })
    expect(buttonOf(working, 'Start for Petra')).toContain('aria-disabled="true"')
    expect(buttonOf(working, 'Done for Petra')).not.toContain('aria-disabled')
    expect(buttonOf(working, 'Take back')).toContain('aria-disabled="true"')
    expect(working).toContain('>They work on it already.<')
    expect(working).toContain('>They took it themselves: there is nothing to take back.<')
    expect(working).not.toContain('Take back all')
    // The lead's line stands wherever something can be taken back, never where nothing was given.
    expect(working).not.toContain('does not stop the work')
  })

  it('no network: it says what works; Start for and Done for stay, giving and taking back wait', () => {
    const html = drawSheet({ online: false })
    expect(html).toContain(CATALOGUE.en['hand-acts']!['person.offline']!)
    for (const words of ['Start for Omar', 'Done for Omar']) expect(buttonOf(html, words)).not.toContain('aria-disabled')
    for (const words of ['Give to another…', 'Take back all 2', 'A basket…', 'A whole order…']) expect(buttonOf(html, words), words).toContain('aria-disabled="true"')
  })

  it('a person with nothing: said in words, and Give more; the leader\'s own name is "You"', () => {
    const html = drawSheet({ person: personOf('w-4', 'w-4'), basket: null })
    expect(html).toContain('Has no basket now.')
    expect(html).toContain('not signed in today')
    expect(html).toContain('>You<')
    expect(html).toContain('A basket…')
  })

  it('en, it and ur: no key left', () => {
    for (const locale of LOCALES3) for (const html of [drawSheet({}, locale), drawSheet({ online: false }, locale), drawFor({}, locale), drawFor({ act: 'start', reason: 'other' }, locale)]) expect(html).not.toMatch(/(?:^|[\s>"])(?:person|act|held|for|order|said|leader|undo)\.[a-zA-Z]+/)
  })
})

describe('S5 N25 — Done for and Start for (picture floor-donefor)', () => {
  it('the basket, the pieces, why, what the record says, ONE button with the whole act', () => {
    const html = drawFor()
    expect(html).toContain('Done for Omar')
    expect(html.replace(/<\/?bdi>/g, '')).toContain('B-0000CH · Knee slider · 4 Stitching')
    expect(html).toContain('40 of 40')
    expect(html.match(/role="radio"/g)).toHaveLength(4)
    for (const words of ['Forgot to scan', 'Phone not working', 'Not here now', 'Other…', 'Marked', 'Undo for 2 minutes.']) expect(html, words).toContain(words)
    expect(buttonOf(html, 'Done for Omar — 40 pieces')).not.toContain('aria-disabled')
  })

  it('held until there is a reason; "Other…" asks a few words', () => {
    expect(buttonOf(drawFor({ reason: null }), 'Done for Omar — 40 pieces')).toContain('aria-disabled="true"')
    const other = drawFor({ reason: 'other' })
    expect(other).toContain('Say why in a few words')
    expect(buttonOf(other, 'Done for Omar — 40 pieces')).toContain('aria-disabled="true"')
    expect(buttonOf(drawFor({ reason: 'other', note: 'no hands' }), 'Done for Omar — 40 pieces')).not.toContain('aria-disabled')
  })

  it('Start for asks no pieces; a garment neither', () => {
    const start = drawFor({ act: 'start' })
    expect(start).not.toContain('Pieces done')
    expect(start).toContain('Why do you start it for Omar?')
    expect(drawFor({ basket: { ...entry().basket, pieces: null }, good: 1 })).not.toContain('Pieces done')
  })
})

describe('S5 N25 — the container (pins)', () => {
  const container = src('./PersonWindow.tsx')

  it('one window at a time; Start for and Done for go online first and stay on the phone with no network; taking back is online only', () => {
    expect(container).toContain("kind: act === 'start' ? 'production.scan.onBehalfStart' : 'production.scan.onBehalf',")
    expect(container).toContain("if (!online) return refused({ kind: 'offline' })")
    // Kept with no network: the sync asks nobody, so a step of other work goes with the entry's own reason.
    expect(container).toContain('kindReason: kindReason ?? kindReasonOf(onBehalfReasonText(reason.reasonCode, reason.note ?? null))')
    expect(container).toContain('open={anyway !== null}')
    expect(container.match(/open: anyway === null,/g)).toHaveLength(2)
  })

  it('the warnings in the floor\'s words, the person\'s other work said about THEM; a hard stop or an unknown code opens no window', () => {
    const tb = createTranslator('en', CATALOGUE.en['floor-basket']!)
    const th = createTranslator('en', CATALOGUE.en['hand-acts']!)
    const refused = (paths: readonly string[]) => taskProblemOf(new ApiError('conflict', 409, 'conflict', 'x', null, paths.map((path) => ({ path, message: 'x' }))))
    expect(personWarningsOf(refused(['override/OTHER_RUNNING']), tb, th)).toEqual([{ code: 'OTHER_RUNNING', words: 'They work on another basket: it is paused first.' }])
    expect(personWarningsOf(refused(['override/BASKET_OTHER_TEAM', 'override/PERSON_OTHER_TEAM']), tb, th)!.map((one) => one.code)).toEqual(['BASKET_OTHER_TEAM', 'PERSON_OTHER_TEAM'])
    // Nobody looked at the garment at Quality, or at the tag, the paper and the bag: a reason passes it, so the window opens, in every language.
    for (const locale of ['en', 'it'] as const) {
      const said = personWarningsOf(refused(['override/CHECK_POINTS_NOT_TICKED', 'override/PACK_POINTS_NOT_TICKED']), createTranslator(locale, CATALOGUE[locale]['floor-basket']!), th)!
      expect(said.map((one) => /^anyway\.|^x$/.test(one.words))).toEqual([false, false])
    }
    expect(personWarningsOf(refused(['refusal/BEHALF_NO_NOTICE']), tb, th)).toBeNull()
    expect(personWarningsOf(refused(['override/SOMETHING_NEW']), tb, th)).toBeNull()
  })

  it('the team read is kept for THIS person only, in page memory', () => {
    keepTeam('w-me', TEAM, 5)
    expect(keptTeamOf('w-me')).toEqual({ team: TEAM, at: 5 })
    expect(keptTeamOf('w-other')).toBeNull()
    expect(keptTeamOf(null)).toBeNull()
    expect(src('../kept.ts')).not.toMatch(/localStorage|sessionStorage|indexedDB/)
  })
})

describe('S5 N25 N27 — the rows and the lists', () => {
  it('Given stands apart from Waiting, also for a department picked; a given basket that is worked on counts as Working', () => {
    const rows = TEAM.orders[0]!.baskets
    expect(rows.filter((one) => keeps('given', one)).map((one) => one.code)).toEqual(['SEED-BN-0000CH', 'SEED-BN-0000CJ'])
    expect(rows.filter((one) => keeps('waiting', one)).map((one) => one.code)).toEqual(['SEED-BN-0000CL'])
    expect(isGiven({ state: 'WORKING', givenTo: rows[0]!.givenTo })).toBe(false)
    expect(numbersOf(TEAM, STITCHING.id)).toEqual({ working: 1, given: 2, waiting: 1, late: 0, problem: 0 })
  })

  it('a row says who has it: "Given · Omar", "Working · Petra"', () => {
    const [given, , working] = TEAM.orders[0]!.baskets
    const drawRow = (look: ReturnType<typeof rowLookOf>) => draw(createElement(LeadRow, { look: { ...look, joined: true }, now: 0, stepLabel: 'x', readyWord: 'y', onOpen: () => undefined })).replace(/<[^>]+>/g, '')
    expect(drawRow(rowLookOf(given!, 'en', null))).toContain('Given·Omar')
    expect(drawRow(rowLookOf(working!, 'en', 'Petra Printer'))).toContain('Working·Petra')
  })

  it('a person\'s chips: codes, never a count; not signed in today is said', () => {
    const chips = (person: Parameters<typeof PersonChips>[0]['person']) => draw(createElement(PersonChips, { person })).replace(/<[^>]+>/g, '')
    const none = { working: [], given: [], elsewhere: false, free: false, away: false }
    expect(chips({ ...none, working: [{ code: 'SEED-BN-0000CK', paused: false }], given: ['SEED-BN-0000CH'] })).toBe('B-0000CKB-0000CH')
    expect(chips({ ...none, free: true })).toBe('Free')
    expect(chips({ ...none, away: true })).toBe(CATALOGUE.en['floor-basket']!['leader.away'])
  })

  it('Give a whole order… from a person: the team\'s orders, a row each', () => {
    const html = draw(createElement(GiveWindowView, { model: { open: true, title: 'Give a whole order · Omar', state: 'ready', people: null, baskets: null, orders: [{ salesOrderId: 'so-1', title: 'SEED-C1 · Knee sliders', number: 'SEED-SO-1', picture: null, baskets: 2 }], said: null, busy: false }, onAction: () => undefined }))
    expect(html).toContain('Which order?')
    expect(html).toContain('SEED-C1 · Knee sliders')
    expect(html.replace(/<\/?bdi>/g, '')).toContain('SEED-SO-1 · 2 baskets')
  })
})
