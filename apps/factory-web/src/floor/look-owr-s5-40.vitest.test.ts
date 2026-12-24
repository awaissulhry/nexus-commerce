import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FloorWords, useFloorWords } from '../lib/floor-words/FloorWords'
import { FloorWordsProvider } from '../lib/floor-words/provider'
import type { FloorLocale } from '../lib/i18n/locales'
import { CATALOGUE, messagesFor, URDU } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { forYouWordsOf } from './basket/for-you'
import { basketHome, basketRead, FRAME, PACKING, QUALITY, STITCHING } from './basket/fixtures'
import { flag } from './basket/help/fixtures'
import { AskCardView } from './basket/help/view/AskCardView'
import { HelpWindowView, type HelpWindowModel } from './basket/help/view/HelpWindowView'
import { ProblemCardView } from './basket/help/view/ProblemCardView'
import { HoldFlag, RestrictedFlag } from './basket/hold-flags'
import { BasketHomeView, type BasketHomeViewModel } from './basket/home/view/BasketHomeView'
import { DepartmentButton, DepartmentPickWindow, type DepartmentPickModel } from './basket/home/view/DepartmentPick'
import { deptOf, dockOf, elsewhereOf, homeOf, qualityOf, stepBarOf, viewOf } from './basket/model'
import { BasketPageView, type BasketPageViewModel } from './basket/page/view/BasketPageView'
import { RowFlags, StateFlag } from './basket/parts'
import { WorkerMark } from './basket/row-words'
import { STEPS_READY } from './basket/steps'
import { phoneNavOf } from './frame/phone-nav'
import { PhoneBar, PhoneHead, PhoneTabs } from './frame/view/PhoneBars'
import { MeView, type MeModel } from './me/view/MeView'

/**
 * owr-s5-40 — an Urdu floor draws each word on TWO lines, as the design (P/floor.js:7–8 FL / FW; R4 § 3 "the Urdu word above its small
 * English word"; look/S5.md S5-8 (2)): Me, the basket page, the Help window (Problem / Ask), the home, the bars — through the ONE part
 * lib/floor-words (FloorWords / useFloorWords), the English line from the en catalogue. The Italian and English floor stay one line, byte
 * for byte. Written, run at the end (Owner rule "checks only at the end").
 */

// fl8's help parts read the floor app (its queue, its person): a page drawn alone draws their places empty (as urdu.vitest, basket.vitest);
// the cards' views are drawn on their own below, the tiles are read as source.
vi.mock('./basket/help', () => ({ HELP_READY: false, ProblemTile: () => null, AskTile: () => null, PhotoTile: () => null, NotesTile: () => null, AskWindow: () => null, ProblemCard: () => null, AskCard: () => null }))
// The DS Modal opens only in a browser (null until hydrated, then a portal): here it draws in place — its title, its body, its foot — so a
// window's own words are read (as lib/chat-panel/delete/delete.vitest and S2's progress.vitest draw it); closed, it draws nothing.
vi.mock('../lib/i18n/ds-parts', async (original) => {
  const actual = await original<typeof import('../lib/i18n/ds-parts')>()
  const { createElement: h } = await import('react')
  const Modal = ({ open, title, children, footer }: { open: boolean; title?: unknown; children?: unknown; footer?: unknown }) =>
    open ? h('section', { role: 'dialog' }, h('h2', null, title as never), children as never, h('footer', null, footer as never)) : null
  return { ...actual, Modal }
})

/** A floor screen drawn as the floor app draws it: the floor's language, the words of the base (Urdu = its drafts over English). */
const drawIn = (locale: FloorLocale, namespaces: readonly string[], node: ReactElement): string =>
  renderToString(createElement(FloorWordsProvider, { locale, children: createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, [...namespaces]), children: node }) }))

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** As React writes text into markup. */
const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;')
const en = (namespace: string, key: string): string => CATALOGUE.en[namespace]![key]!
const ur = (namespace: string, key: string): string => URDU[namespace]![key]!
/** The two lines FloorWords draws for a key in Urdu: the Urdu word, then its small English word (hidden from a screen reader). */
const pair = (namespace: string, key: string): string =>
  `<span class="fw-fwords"><span class="fw-fwords-main" lang="ur" dir="rtl">${esc(ur(namespace, key))}</span><span class="fw-fwords-sub" aria-hidden="true" lang="en" dir="ltr">${esc(en(namespace, key))}</span></span>`
const times = (html: string, words: string): number => html.split(words).length - 1
/** The markup from the first `from` to the next `to` after it. */
const between = (html: string, from: string, to: string): string => {
  const at = html.indexOf(from)
  expect(at, from).toBeGreaterThan(-1)
  return html.slice(at, html.indexOf(to, at))
}
const ONE_LINE: readonly ('it' | 'en')[] = ['it', 'en']

describe('step 1 — the small English line is hidden from a screen reader (main\'s yes, 2026-12-02): one word read, never two', () => {
  it('FloorWords: the sub line carries aria-hidden; the Urdu word stays readable', () => {
    const html = renderToString(createElement(FloorWords, { words: 'مکمل', english: 'Done' }))
    expect(html).toContain('<span class="fw-fwords-sub" aria-hidden="true" lang="en" dir="ltr">Done</span>')
    expect(html).toContain('<span class="fw-fwords-main" lang="ur" dir="rtl">مکمل</span>')
    expect(html.match(/aria-hidden/g)).toHaveLength(1)
    // the older pin (urdu.vitest) still holds
    expect(html).toContain('lang="en" dir="ltr">Done<')
  })

  it('off Urdu nothing changes: the one word, no two-line part, no aria-hidden', () => {
    expect(renderToString(createElement(FloorWords, { words: 'Done', english: 'Done' }))).toBe('Done')
    expect(renderToString(createElement(FloorWords, { words: 'Fatto', english: null }))).toBe('Fatto')
    const Probe = () => createElement('span', null, useFloorWords('floor-basket')('dock.done'))
    for (const locale of ['it', 'en'] as const) {
      const html = drawIn(locale, ['floor-basket'], createElement(Probe))
      expect(html, locale).not.toContain('fw-fwords')
      expect(html, locale).not.toContain('aria-hidden')
    }
    expect(drawIn('ur', ['floor-basket'], createElement(Probe))).toContain('aria-hidden="true" lang="en" dir="ltr">Done</span>')
  })
})

describe('step 2a — Me (P/floor.js:93 floorMe FW): each word on two lines in Urdu; names, values and the screen reader\'s words one', () => {
  const me = (extra: Partial<MeModel> = {}): MeModel => ({
    name: 'Omar Example',
    role: 'WORKER',
    profile: { team: { id: 't-1', name: 'Team Example' }, leader: { name: 'Tilde Example', self: false }, departments: [], floorLocales: ['it', 'en', 'ur'] },
    state: 'ready',
    departments: [],
    department: null,
    languageName: 'اردو',
    settings: { large: false, sound: true },
    record: [],
    locale: 'ur',
    jobs: ['help', 'incident'],
    ...extra,
  })
  const draw = (locale: FloorLocale, model: MeModel = me()) => drawIn(locale, ['floor', 'floor-help2', 'floor-basket'], createElement(MeView, { model, onAction: () => undefined }))

  it('in Urdu: the role chip, the headings, My day, the settings\' words, Tell the office, Change person, the jobs, Nothing yet', () => {
    const html = draw('ur')
    for (const key of ['me.workerRole', 'me.myDay', 'me.started', 'me.done', 'me.problems', 'me.onlyYou', 'me.settings', 'me.language', 'me.large', 'me.sound', 'me.tell', 'me.person', 'me.record', 'me.recordNone']) {
      expect(html, key).toContain(pair('floor-help2', key))
    }
    for (const key of ['tile.help', 'tile.incident']) expect(html, key).toContain(pair('floor', key))
  })

  it('in Urdu: "Team leader" on two lines, then the leader\'s name ONCE (P FW(\'leaderIs\') + the name, no ":")', () => {
    const html = draw('ur')
    expect(html).toContain(`${pair('floor-help2', 'me.leaderRole')}<bdi>Tilde Example</bdi>`)
    expect(times(html, 'Tilde Example')).toBe(1)
    expect(html).not.toContain(esc(ur('floor-help2', 'me.leaderIs').replace('{name}', 'Tilde Example')))
  })

  it('in Urdu: a setting\'s value stays ONE word (P FWt); the jobs\' group keeps its one-word name for a screen reader', () => {
    const html = draw('ur')
    expect(html).toContain(`<span class="fw-me-val">${esc(ur('floor-help2', 'me.off'))}</span>`)
    expect(html).toContain('<span class="fw-me-val">اردو</span>')
    expect(html).toContain(`aria-label="${esc(ur('floor-help2', 'me.title'))}"`)
    // "No team yet." on two lines too, when there is no team
    expect(draw('ur', me({ profile: { team: null, leader: null, departments: [], floorLocales: ['ur'] } }))).toContain(pair('floor-help2', 'me.noTeam'))
  })

  for (const locale of ONE_LINE) {
    it(`in ${locale === 'it' ? 'Italian' : 'English'}: one line, as before — no two-line part; "Team leader: <name>" as one sentence`, () => {
      const html = draw(locale)
      expect(html).not.toContain('fw-fwords')
      expect(html).toContain(esc(CATALOGUE[locale]['floor-help2']!['me.leaderIs']!.replace('{name}', 'Tilde Example')))
      expect(html).toContain(esc(CATALOGUE[locale]['floor-help2']!['me.myDay']!))
    })
  }
})

describe('step 2b — the basket page (P/floor.js:48 floorBasket): its words, its chips, its cards and tiles on two lines in Urdu', () => {
  const NS = ['floor', 'floor-basket', 'floor-help2', 'floor-chat']
  const CHANGE = 'The chest logo is 2 cm bigger.'
  const pageModel = (extra: Partial<BasketPageViewModel> = {}): BasketPageViewModel => {
    const read = basketRead()
    const v = viewOf(read)!
    const quality = qualityOf(v.quality, v.quality?.steps ?? [])
    const dock = dockOf({ view: v, scanned: false, leader: false, designPending: true, stepsReady: STEPS_READY, quality })
    return {
      frame: { ...FRAME, title: 'Basket B-0431' },
      state: 'ready',
      refusal: null,
      read,
      view: v,
      bar: stepBarOf(v, 'en'),
      readAt: 0,
      speechLang: 'ur-PK',
      scanned: false,
      leader: false,
      stepsReady: STEPS_READY,
      helpReady: false,
      designWords: CHANGE,
      designPending: true,
      elsewhere: elsewhereOf(v),
      dock: { dock, next: deptOf(v.next.department, 'en'), here: null, canAsk: false, busy: false, problem: null },
      qc: null,
      stepsOpen: false,
      askOpen: false,
      photo: null,
      online: true,
      ...extra,
    }
  }
  const draw = (locale: FloorLocale) => drawIn(locale, NS, createElement(BasketPageView, { model: pageModel(), onAction: () => undefined }))

  it('in Urdu: the state chip, Design page, the changed design\'s title, See the design and Got it', () => {
    const html = draw('ur')
    for (const key of ['state.WAITING', 'page.designPage', 'needs.changed', 'needs.seeDesign', 'needs.gotIt']) expect(html, key).toContain(pair('floor-basket', key))
  })

  it('the picture is the product\'s own: the button says so, and promises no design', () => {
    const model = pageModel()
    const read = { ...model.read, picture: { fileId: 'f', src: '/p.png', of: 'PRODUCT' as const } } as typeof model.read
    const html = drawIn('ur', NS, createElement(BasketPageView, { model: { ...model, read }, onAction: () => undefined }))
    expect(html).toContain(pair('floor-basket', 'page.productPicture'))
    expect(html).not.toContain(pair('floor-basket', 'page.designPage'))
  })

  it('"Print without them" was said: the page says that nothing is printed yet, and when it is', () => {
    const html = drawIn('ur', NS, createElement(BasketPageView, { model: pageModel({ fibresSaid: true }), onAction: () => undefined }))
    expect(html).toContain(pair('floor-basket', 'check.withoutFibresSaid'))
    expect(draw('ur')).not.toContain(pair('floor-basket', 'check.withoutFibresSaid'))
    // No printer can print it: the page says that, and never that it prints later.
    const model = pageModel({ fibresSaid: true })
    const wait = { code: 'LABELS', paper: false, people: [], toldAt: null, label: 'NO_PRINTER' }
    const check = { way: { way: 'TILES' as const, why: null }, rights: { mayPass: true, statementNeeded: false, waits: [wait] }, standing: null }
    const stuck = drawIn('ur', NS, createElement(BasketPageView, { model: { ...model, view: { ...model.view, check } as typeof model.view }, onAction: () => undefined }))
    expect(stuck).toContain(esc(ur('floor-basket', 'check.label.NO_PRINTER')))
    expect(stuck).not.toContain(pair('floor-basket', 'check.withoutFibresSaid'))
  })

  it('in Urdu: data stays ONE — the office\'s words, the customer\'s code, the basket\'s name; the step bar keeps one word (P FWt)', () => {
    const html = draw('ur')
    expect(times(html, CHANGE)).toBe(1)
    expect(times(html, '<bdi aria-hidden="true">SEED-C1</bdi>')).toBe(1)
    const bar = between(html, 'fw-bk-stepbar', '</button>')
    expect(bar).not.toContain('fw-fwords')
    expect(bar).toContain(esc(ur('floor-basket', 'stepBar.change')))
  })

  for (const locale of ONE_LINE) {
    it(`in ${locale === 'it' ? 'Italian' : 'English'}: one line, as before`, () => {
      const html = draw(locale)
      expect(html).not.toContain('fw-fwords')
      expect(html).toContain(esc(CATALOGUE[locale]['floor-basket']!['needs.seeDesign']!))
    })
  }

  it('a lock\'s and another department\'s title, the facts\' words and Try again go through the two-line words (source)', () => {
    const page = src('./basket/page/view/BasketPageView.tsx')
    expect(page).toContain('<h1 className="fw-bk-lock-title">{fw(`lock.${restricted}`)}</h1>')
    expect(page).toContain(": fw('elsewhere.offRouteNoNext')) : fw('elsewhere.title')}</h1>")
    for (const words of ["{fw('facts.notDecided')}", "{fw('facts.photos')} <bdi>{basket.photos}</bdi>", "<b>{fw('facts.says')}</b>", "{fw('page.retry')}", "{fw(`needs.hold.${view.hold.kind}`)}"]) expect(page, words).toContain(words)
    // a sentence with a value in it stays one (its value is never written twice)
    expect(page).toContain("tb('elsewhere.offRoute', { step: stepWord(step) })")
  })

  it('the chips every floor screen draws: Urdu over English in Urdu; a name stays one; one word in Italian and English', () => {
    const chips = (locale: FloorLocale) =>
      drawIn(
        locale,
        ['floor-basket'],
        createElement(
          'div',
          null,
          createElement(StateFlag, { state: 'WORKING' }),
          createElement(RowFlags, { first: true, rush: true, problem: true, late: true }),
          createElement(RestrictedFlag),
          createElement(HoldFlag),
          createElement(WorkerMark, { name: 'Omar Example', mine: true }),
          createElement(WorkerMark, { name: 'Ann Example' }),
        ),
      )
    const html = chips('ur')
    for (const key of ['state.WORKING', 'flag.first', 'flag.rush', 'flag.problem', 'flag.late', 'flag.restricted', 'flag.onHold', 'flag.mine']) expect(html, key).toContain(pair('floor-basket', key))
    expect(html).toContain('<bdi>Ann</bdi>')
    for (const locale of ONE_LINE) expect(chips(locale), locale).not.toContain('fw-fwords')
  })

  it('the tiles say their word through the two-line words; the Notes tile keeps its one-word name for a screen reader (source)', () => {
    expect(src('./basket/photo/PhotoTile.tsx')).toContain("{fw('tile.photo')}")
    const notes = src('./basket/notes/NotesTile.tsx')
    expect(notes).toContain("{fw('tile.notes')}")
    expect(notes).toContain("aria-label={count > 0 ? t('tile.notesCount', { count }) : t('tile.notes')}")
    expect(src('./chat/view/parts.tsx')).toContain("{fw('tile.chat')}")
    const qc = src('./basket/dock/QcCard.tsx')
    expect(qc).toContain("{fw(model.packing ? 'qc.packingTitle' : 'qc.title')}")
    expect(qc).toContain("<span>{fw('qc.noFace')}</span>")
  })

  it('the ask card: who answers, what was asked, the state chip on two lines in Urdu; one line in Italian and English', () => {
    const card = (locale: FloorLocale) => drawIn(locale, ['floor-help2'], createElement(AskCardView, { model: { ask: flag({ typeCode: 'ASK_LOGO', to: 'DESIGNER' }), answer: null, answers: false, pending: null, speech: 'ur-PK' }, onAnswer: () => undefined }))
    const html = card('ur')
    for (const key of ['ask.to.DESIGNER', 'ask.code.ASK_LOGO', 'ask.state.asked']) expect(html, key).toContain(pair('floor-help2', key))
    expect(html).toContain(`aria-label="${esc(ur('floor-help2', 'ask.cardLabel'))}"`)
    for (const locale of ONE_LINE) expect(card(locale), locale).not.toContain('fw-fwords')
  })

  it('the problem card: what was told, the state, Photo · Voice, On my way · Solved on two lines in Urdu; the minutes one', () => {
    const card = (locale: FloorLocale) => drawIn(locale, ['floor-help2'], createElement(ProblemCardView, { model: { flag: flag({ typeCode: 'DAMAGED' }), picture: null, online: true, answers: true, pending: null, sent: null }, onAction: () => undefined }))
    const html = card('ur')
    for (const key of ['problem.code.DAMAGED', 'card.state.TOLD', 'card.photo', 'window.voice', 'card.onMyWay', 'card.solved']) expect(html, key).toContain(pair('floor-help2', key))
    const minutes = between(html, 'class="fw-h2-minutes"', '</span>')
    expect(minutes).toContain('3')
    expect(minutes).not.toContain('fw-fwords')
    for (const locale of ONE_LINE) expect(card(locale), locale).not.toContain('fw-fwords')
  })
})

describe('step 2c — the Problem and Ask windows (P/floor.js:124 floorModal): the tiles and questions on two lines; the title one (P FWt)', () => {
  const helpModel = (group: 'PROBLEM' | 'ASK', extra: Partial<HelpWindowModel> = {}): HelpWindowModel => ({
    group,
    open: true,
    step: { kind: 'tiles' },
    basket: { code: 'B-0431', picture: null },
    tiles: group === 'ASK' ? [{ code: 'ASK_LOGO', typeId: 'type-logo' }] : [{ code: 'MATERIAL', typeId: 'type-material' }, { code: 'DAMAGED', typeId: 'type-damaged' }],
    whom: group === 'ASK' ? 'DESIGNER' : null,
    none: null,
    departments: [],
    online: true,
    ...extra,
  })
  const draw = (locale: FloorLocale, model: HelpWindowModel) => drawIn(locale, ['floor-help2', 'floor-basket', 'floor-machine'], createElement(HelpWindowView, { model, onAction: () => undefined }))

  it('the Problem window in Urdu: the line beside the picture, every kind, Photo; the title one line', () => {
    const html = draw('ur', helpModel('PROBLEM'))
    for (const key of ['problem.lead', 'problem.code.MATERIAL', 'problem.code.DAMAGED', 'card.photo']) expect(html, key).toContain(pair('floor-help2', key))
    const title = between(html, '<h2>', '</h2>')
    expect(title).toContain('B-0431')
    expect(title).not.toContain('fw-fwords')
    expect(html).toContain(`aria-label="${esc(ur('floor-help2', 'problem.question'))}"`)
  })

  it('the Ask window in Urdu: whom you ask, the two people, the question, the need; the tile\'s hint stays one word', () => {
    const html = draw('ur', helpModel('ASK'))
    for (const key of ['ask.whom', 'ask.to.DESIGNER', 'ask.to.TEAM_LEADER', 'ask.question', 'ask.code.ASK_LOGO']) expect(html, key).toContain(pair('floor-help2', key))
    expect(html).toContain(`aria-description="${esc(ur('floor-help2', 'ask.to.DESIGNER'))}"`)
  })

  it('the department step and Try again in Urdu', () => {
    expect(draw('ur', helpModel('PROBLEM', { step: { kind: 'department' } }))).toContain(pair('floor-help2', 'department.first'))
    expect(draw('ur', helpModel('PROBLEM', { step: { kind: 'already', basketCode: 'B-0431' } }))).toContain(pair('floor-help2', 'window.again'))
  })

  for (const locale of ONE_LINE) {
    it(`in ${locale === 'it' ? 'Italian' : 'English'}: one line, as before`, () => {
      for (const model of [helpModel('PROBLEM'), helpModel('ASK'), helpModel('PROBLEM', { step: { kind: 'department' } })]) expect(draw(locale, model), model.group).not.toContain('fw-fwords')
    })
  }
})

describe('step 2d — the home (P/floor.js floorHome, fbRow; P/fsteps.js forYou): its words and its rows\' chips on two lines in Urdu', () => {
  const PHONE_FRAME = { ...FRAME, phone: { nav: phoneNavOf({ leader: false, onChain: false, path: '/floor', from: null }), person: 'w-1' } }
  const homeModel = (extra: Partial<BasketHomeViewModel> = {}): BasketHomeViewModel => ({
    frame: PHONE_FRAME,
    pick: { current: deptOf(STITCHING, 'en'), open: false, departments: [STITCHING, QUALITY, PACKING].map((look) => deptOf(look, 'en')!), stations: null, problem: null, busy: false },
    state: 'ready',
    lists: homeOf(basketHome(), []),
    locale: 'en',
    readAt: 0,
    flash: null,
    ...extra,
  })
  const NS = ['floor', 'floor-basket', 'floor-help2', 'floor-chat']
  const draw = (locale: FloorLocale, model: BasketHomeViewModel = homeModel()) => drawIn(locale, NS, createElement(BasketHomeView, { model, onAction: () => undefined }))

  it('in Urdu: For you, a line\'s title, Scan a basket, the headings, the rows\' chips', () => {
    const html = draw('ur')
    for (const key of ['homePage.forYou', 'item.ANSWER', 'item.CHANGED_DESIGN', 'homePage.scan', 'homePage.here', 'homePage.next', 'state.WAITING', 'state.WORKING', 'flag.first', 'flag.problem']) {
      expect(html, key).toContain(pair('floor-basket', key))
    }
    // the office's words stay one
    expect(times(html, 'Use the logo of the 2026 file.')).toBe(1)
  })

  it('in Urdu: the phone\'s bottom bar keeps ONE word (P FWt), as before', () => {
    const html = draw('ur')
    const bar = between(html, 'class="fw-fbar"', '</nav>')
    expect(bar).not.toContain('fw-fwords')
    expect(bar).toContain(esc(ur('floor', 'nav.baskets')))
  })

  it('in Urdu: an empty department says it on two lines', () => {
    expect(draw('ur', homeModel({ lists: homeOf(basketHome({ here: [], comingNext: [] }), []) }))).toContain(pair('floor-basket', 'homePage.nothingHere'))
  })

  it('a reason\'s words come through the two-line words in Urdu (for-you.ts takes the floor\'s translator); the office\'s words as written', () => {
    const fw = (key: string) => `<${key}>`
    expect(forYouWordsOf({ kind: 'PROBLEM', words: 'DAMAGED', call: null }, fw)).toBe('<problem.code.DAMAGED>')
    expect(forYouWordsOf({ kind: 'ANSWER', words: 'Use the logo of the 2026 file.', call: null }, fw)).toBe('Use the logo of the 2026 file.')
  })

  it('the department button and window: "Department" and the window\'s line on two lines in Urdu', () => {
    const pick: DepartmentPickModel = { current: null, open: true, departments: [STITCHING, QUALITY].map((look) => deptOf(look, 'ur')!), stations: null, problem: null, busy: false, leader: false }
    const button = (locale: FloorLocale) => drawIn(locale, ['floor-basket'], createElement(DepartmentButton, { current: null, onPress: () => undefined }))
    const window = (locale: FloorLocale) => drawIn(locale, ['floor-basket'], createElement(DepartmentPickWindow, { model: pick, onAction: () => undefined }))
    expect(button('ur')).toContain(pair('floor-basket', 'dept.none'))
    expect(button('ur')).toContain(`aria-label="${esc(ur('floor-basket', 'dept.none'))}"`)
    expect(window('ur')).toContain(pair('floor-basket', 'dept.noteWorker'))
    for (const locale of ONE_LINE) {
      expect(button(locale), locale).not.toContain('fw-fwords')
      expect(window(locale), locale).not.toContain('fw-fwords')
    }
  })

  for (const locale of ONE_LINE) {
    it(`in ${locale === 'it' ? 'Italian' : 'English'}: one line, as before`, () => {
      const html = draw(locale)
      expect(html).not.toContain('fw-fwords')
      expect(html).toContain(esc(CATALOGUE[locale]['floor-basket']!['homePage.here']!))
    })
  }
})

describe('step 2e — the bars (P/floor.js:117–122 floorApp): the head\'s Back and the tab row on two lines in Urdu; the bottom bar one word', () => {
  const nav = phoneNavOf({ leader: true, onChain: false, path: '/floor/basket/B-0431', from: 'home' })
  const head = (locale: FloorLocale) =>
    drawIn(
      locale,
      ['floor', 'floor-basket'],
      createElement(PhoneHead, { nav, department: null, person: 'Omar Example', team: null, locale, onBack: () => undefined, onDepartment: () => undefined, onHelp: () => undefined }),
    )
  const tabs = (locale: FloorLocale) => drawIn(locale, ['floor', 'floor-basket'], createElement(PhoneTabs, { nav, onPage: () => undefined }))
  const bar = (locale: FloorLocale) => drawIn(locale, ['floor', 'floor-basket'], createElement(PhoneBar, { nav, onPage: () => undefined }))

  it('the head in Urdu: Back and "Department" (none picked) on two lines; Back\'s name for a screen reader one word; the name one line', () => {
    const html = head('ur')
    expect(nav.back).toBe(true)
    expect(html).toContain(pair('floor', 'nav.back'))
    expect(html).toContain(`aria-label="${esc(ur('floor', 'nav.back'))}"`)
    expect(html).toContain(pair('floor-basket', 'dept.title'))
    expect(html).toContain('<bdi>Omar Example</bdi>')
  })

  it('the tab row in Urdu: every tab on two lines (P FW(k))', () => {
    const html = tabs('ur')
    for (const key of ['nav.baskets', 'nav.boardLong', 'nav.scan', 'nav.chains', 'nav.me']) expect(html, key).toContain(pair('floor', key))
  })

  it('the bottom bar in Urdu: ONE word per page, as P (FWt(k))', () => {
    const html = bar('ur')
    expect(html).not.toContain('fw-fwords')
    for (const key of ['nav.baskets', 'nav.board', 'nav.scan', 'nav.me']) expect(html, key).toContain(esc(ur('floor', key)))
  })

  for (const locale of ONE_LINE) {
    it(`in ${locale === 'it' ? 'Italian' : 'English'}: the head, the tab row and the bar one line, as before`, () => {
      for (const html of [head(locale), tabs(locale), bar(locale)]) expect(html).not.toContain('fw-fwords')
      expect(tabs(locale)).toContain(esc(CATALOGUE[locale].floor!['nav.boardLong']!))
    })
  }
})
