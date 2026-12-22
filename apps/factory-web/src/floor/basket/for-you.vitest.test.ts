import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createTranslator, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { ForYouCall, ForYouItem } from './api'
import { basketReadSchema, basketTeamSchema } from './api'
import { askerOf, designWordsOf, DESIGN_CHANGED_PREFIX, forYouActsOf, forYouChipOf, forYouCodeOf, forYouWordsOf, isCallCard } from './for-you'
import { ForYouList } from './home/view/ForYouList'
import { AskCardView, type AskCardModel } from './help/view/AskCardView'
import { flag } from './help/fixtures'

/**
 * owr-s5-14 (look/S5.md W-83, W-19, W-118, W-82) — For you as the prototype draws it, and the worker's answered ask (written, run at the
 * end: Owner rule). The words are the page's (a reason's words, never its code; a changed design without the note's prefix); the team
 * leader's waiting problems and asks carry their buttons (On my way · Solved, I take it · Answered: today's call steps); an answered ask
 * stays on the basket with "Answered", its words in its card.
 */

const HERE = fileURLToPath(new URL('.', import.meta.url))
const NAMESPACES = ['floor', 'floor-basket', 'floor-help2'] as const
const LANGUAGES = ['en', 'it', 'ur'] as const
type Language = (typeof LANGUAGES)[number]

/** floor-help2 in a language (Urdu: its drafts over the English words, as the floor app shows them). */
const help2 = (language: Language) => createTranslator(language === 'ur' ? 'en' : language, messagesFor(language, ['floor-help2'])['floor-help2']!)
const words = (language: Language, namespace: string, key: string): string => messagesFor(language, [namespace])[namespace]![key]!

const call = (extra: Partial<ForYouCall> = {}): ForYouCall => ({ callId: 'call-1', typeCode: 'DAMAGED', state: 'SENT', minutes: 0, escalated: false, by: null, ...extra })
const line = (kind: ForYouItem['kind'], extra: Partial<ForYouItem> = {}): ForYouItem => ({ kind, bundleId: 'bnd-B-0405', code: 'B-0405', words: '', at: '2026-11-30T09:00:00.000Z', picture: null, call: null, ...extra })

const draw = (element: ReactElement, language: Language) => renderToString(createElement(I18nProvider, { locale: language === 'ur' ? 'en' : language, messages: messagesFor(language, NAMESPACES) }, element))
const RAW = /(?:^|[\s>"·])(?:DAMAGED|PAPER|MATERIAL|MACHINE|UNCLEAR|ASK_[A-Z_]+)(?=[\s<"·]|$)/
const LEFT_KEY = /(?:^|[\s>"])(?:homePage|item|card|ask|answer|problem|leader)\.[a-zA-Z.]+/

describe('step 2 — the words of a line: the reason in the page\'s language, never the code (W-83, W-118)', () => {
  for (const language of LANGUAGES) {
    it(`${language}: "Your problem is solved" names the basket only, as the prototype (P/fplus.js:243: no text); a waiting problem says its reason's words`, () => {
      const th = help2(language)
      expect(forYouWordsOf(line('SOLVED', { call: call({ typeCode: 'DAMAGED', state: 'SOLVED' }) }), th)).toBe('')
      expect(forYouWordsOf(line('SOLVED', { call: call({ typeCode: 'PAPER', state: 'SOLVED' }) }), th)).toBe('')
      expect(forYouWordsOf(line('PROBLEM', { words: 'Damaged piece', call: call() }), th)).toBe(words(language, 'floor-help2', 'problem.code.DAMAGED'))
      expect(forYouWordsOf(line('ASK', { words: 'Ask: send it to the patch team', call: call({ typeCode: 'ASK_TO_PATCH' }) }), th)).toBe(words(language, 'floor-help2', 'ask.code.ASK_TO_PATCH'))
    })
  }

  it('an older server\'s line (no call; the code as its words) never shows the code: a solved one names the basket only, a waiting one says the reason', () => {
    const th = help2('en')
    expect(forYouCodeOf(line('SOLVED', { words: 'PAPER' }))).toBe('PAPER')
    expect(forYouWordsOf(line('SOLVED', { words: 'PAPER' }), th)).toBe('')
    expect(forYouWordsOf(line('PROBLEM', { words: 'PAPER' }), th)).toBe('Page lost or damaged')
    expect(forYouWordsOf(line('PROBLEM', { words: 'SAFETY_STOP' }), th)).toBe('')
    expect(forYouCodeOf(line('ANSWER', { words: 'Use the logo of the 2026 file.' }))).toBeNull()
  })

  it('an answer says the office\'s words as written; an answer without words says none (the leader\'s "Answered")', () => {
    const th = help2('it')
    expect(forYouWordsOf(line('ANSWER', { words: 'Use the logo of the 2026 file.', call: call({ typeCode: 'ASK_LOGO', state: 'SOLVED' }) }), th)).toBe('Use the logo of the 2026 file.')
    expect(forYouWordsOf(line('ANSWER', { words: '', call: call({ typeCode: 'ASK_PATCH', state: 'SOLVED' }) }), th)).toBe('')
  })
})

describe('step 6 — the changed design\'s words without the note\'s prefix (W-82)', () => {
  it('takes the prefix off once, keeps the words as written', () => {
    expect(DESIGN_CHANGED_PREFIX).toBe('The design changed:')
    expect(designWordsOf('The design changed: The chest logo is 2 cm bigger.')).toBe('The chest logo is 2 cm bigger.')
    expect(designWordsOf('The chest logo is 2 cm bigger.')).toBe('The chest logo is 2 cm bigger.')
    expect(designWordsOf(null)).toBeNull()
    expect(forYouWordsOf(line('CHANGED_DESIGN', { words: 'The design changed: The chest logo is 2 cm bigger.' }), help2('en'))).toBe('The chest logo is 2 cm bigger.')
  })

  it('the basket page hands the yellow note its words without the prefix', () => {
    const page = readFileSync(join(HERE, 'page/BasketPage.tsx'), 'utf8')
    expect(page).toMatch(/designWords: designWordsOf\(/)
  })
})

describe('step 1 — the leader\'s buttons on a waiting line, as the prototype (W-83, W-19)', () => {
  it('a problem: On my way while nobody comes, then Solved; nothing once solved', () => {
    expect(forYouActsOf(line('PROBLEM', { call: call({ state: 'SENT' }) })).map((act) => [act.step, act.word])).toEqual([['ON_THE_WAY', 'card.onMyWay'], ['SOLVED', 'card.solved']])
    expect(forYouActsOf(line('PROBLEM', { call: call({ state: 'SENT', escalated: true }) })).map((act) => act.word)).toEqual(['card.onMyWay', 'card.solved'])
    expect(forYouActsOf(line('PROBLEM', { call: call({ state: 'ON_THE_WAY' }) })).map((act) => act.word)).toEqual(['card.solved'])
    expect(forYouActsOf(line('PROBLEM', { call: call({ state: 'SOLVED' }) }))).toEqual([])
  })

  it('an ask: I take it while asked (today\'s ON_THE_WAY), Answered (today\'s SOLVED); no I take it once someone works on it', () => {
    const ask = (state: string) => line('ASK', { call: call({ typeCode: 'ASK_TO_PATCH', state }) })
    expect(forYouActsOf(ask('SENT')).map((act) => [act.step, act.word])).toEqual([['ON_THE_WAY', 'ask.takeIt'], ['SOLVED', 'ask.answered']])
    expect(forYouActsOf(ask('ON_THE_WAY')).map((act) => act.word)).toEqual(['ask.answered'])
    expect(forYouActsOf(ask('SOLVED'))).toEqual([])
  })

  it('owr-s5-15\'s access ask ("Let me work on this basket", ASK_ACCESS): Answered only, never I take it (P/fsteps.js fAskCards)', () => {
    const access = (state: string) => line('ASK', { call: call({ typeCode: 'ASK_ACCESS', state }) })
    expect(forYouActsOf(access('SENT')).map((act) => [act.step, act.word])).toEqual([['SOLVED', 'ask.answered']])
    expect(forYouActsOf(access('ON_THE_WAY')).map((act) => act.word)).toEqual(['ask.answered'])
    expect(forYouActsOf(access('SOLVED'))).toEqual([])
    expect(isCallCard(access('SENT'))).toBe(true)
  })

  it('a news line and a line with no call carry no button', () => {
    for (const kind of ['SOLVED', 'ANSWER', 'CHANGED_DESIGN', 'HANDOVER'] as const) expect(forYouActsOf(line(kind, { call: call({ state: 'SOLVED' }) }))).toEqual([])
    expect(forYouActsOf(line('PROBLEM'))).toEqual([])
    expect(isCallCard(line('PROBLEM'))).toBe(false)
    expect(isCallCard(line('PROBLEM', { call: call() }))).toBe(true)
  })

  it('the state chips: Told (yellow ⌛) · The team leader comes (blue) · It is at the office now (red); Asked · Works on it', () => {
    expect(forYouChipOf(line('PROBLEM', { call: call({ state: 'SENT' }) }))).toEqual({ key: 'card.state.TOLD', tone: 'warning', mark: 'hourglass' })
    expect(forYouChipOf(line('PROBLEM', { call: call({ state: 'SEEN' }) }))).toEqual({ key: 'card.state.SEEN', tone: 'info', mark: 'hourglass' })
    expect(forYouChipOf(line('PROBLEM', { call: call({ state: 'ON_THE_WAY' }) }))).toEqual({ key: 'card.state.COMES', tone: 'info', mark: 'comes' })
    expect(forYouChipOf(line('PROBLEM', { call: call({ state: 'SENT', escalated: true }) }))).toEqual({ key: 'card.state.OFFICE', tone: 'danger', mark: 'office' })
    expect(forYouChipOf(line('ASK', { call: call({ typeCode: 'ASK_OTHER', state: 'SENT' }) }))).toEqual({ key: 'ask.state.asked', tone: 'warning', mark: 'hourglass' })
    expect(forYouChipOf(line('ASK', { call: call({ typeCode: 'ASK_OTHER', state: 'ON_THE_WAY' }) }))).toEqual({ key: 'ask.state.taken', tone: 'info', mark: 'play' })
  })

  it('who asked: the first name only, and only where the site names workers (the server sends a name only then)', () => {
    expect(askerOf(line('ASK', { call: call({ by: 'Omar Demo' }) }))).toBe('Omar')
    expect(askerOf(line('ASK', { call: call({ by: null }) }))).toBeNull()
    expect(askerOf(line('ASK'))).toBeNull()
  })

  it('the reads carry the call (an older server sends none: the line stays plain)', () => {
    const team = basketTeamSchema.parse({ team: null, numbers: { working: 0, waiting: 0, late: 0, problem: 1 }, forYou: [{ kind: 'PROBLEM', bundleId: 'bnd-B-0405', code: 'B-0405', words: 'Damaged piece', at: '2026-11-30T09:00:00.000Z', picture: null, call: call() }, { kind: 'HANDOVER', bundleId: null, code: null, words: 'Needle 3 is slow.', at: '2026-11-30T06:00:00.000Z', picture: null }], orders: [], people: [], doneToday: 0 })
    expect(team.forYou[0]!.call).toMatchObject({ callId: 'call-1', typeCode: 'DAMAGED', state: 'SENT' })
    expect(team.forYou[1]!.call).toBeUndefined()
  })
})

const LEADER_LINES: ForYouItem[] = [
  line('PROBLEM', { words: 'Damaged piece', call: call({ callId: 'call-p', typeCode: 'DAMAGED', state: 'SENT', minutes: 0 }) }),
  line('ASK', { bundleId: 'bnd-B-0406', code: 'B-0406', words: 'Ask: send it to the patch team', at: '2026-11-30T09:05:00.000Z', call: call({ callId: 'call-a', typeCode: 'ASK_TO_PATCH', state: 'SENT', by: 'Omar Demo' }) }),
]

describe('step 1 — the leader\'s For you: the waiting problem and ask as the prototype\'s cards (W-83, W-19)', () => {
  for (const language of LANGUAGES) {
    it(`${language}: "B-0405 · Damaged piece", Told · 0 min, On my way · Solved; the ask "B-0406" over its words, Omar, Asked, I take it · Answered — no code, no key`, () => {
      const html = draw(createElement(ForYouList, { items: LEADER_LINES, onOpen: () => undefined, onAnswer: () => undefined, pending: null }), language)
      for (const key of ['card.onMyWay', 'card.solved', 'ask.takeIt', 'ask.answered', 'card.state.TOLD', 'ask.state.asked', 'problem.code.DAMAGED', 'ask.code.ASK_TO_PATCH']) expect(html, key).toContain(words(language, 'floor-help2', key))
      expect(html).toContain('fw-fy-call')
      expect(html.match(/fw-h2-inl/g)?.length).toBe(4)
      expect(html).toContain('Omar')
      expect(html).not.toContain('Omar Demo')
      expect(html).toContain(words(language, 'floor-basket', 'homePage.openBasket').replace('{code}', 'B-0405'))
      expect(RAW.test(html), 'a raw code').toBe(false)
      expect(html.match(LEFT_KEY)?.[0] ?? null).toBeNull()
      // "Ask" is not said twice: the card names the basket and what was asked, not the word "Ask: …" of the type's label
      expect(html).not.toContain('Ask: send it to the patch team')
    })
  }

  it('the answer saved on this phone holds THAT line\'s buttons and shows its ticks; the other line stays free', () => {
    const html = draw(createElement(ForYouList, { items: LEADER_LINES, onOpen: () => undefined, onAnswer: () => undefined, pending: { callId: 'call-p', ticks: 'saved' } }), 'en')
    expect(html.match(/fw-fy-ticks/g)?.length).toBe(1)
    expect(html.indexOf('fw-fy-ticks')).toBeLessThan(html.indexOf('B-0406'))
  })

  it('a worker (no onAnswer) sees plain lines: no buttons; "Your problem is solved · B-0405", no reason words, no code', () => {
    const html = draw(createElement(ForYouList, { items: [line('SOLVED', { call: call({ typeCode: 'PAPER', state: 'SOLVED' }) }), line('SOLVED', { at: '2026-11-30T09:10:00.000Z', call: call({ callId: 'call-2', typeCode: 'DAMAGED', state: 'SOLVED' }) })], onOpen: () => undefined }), 'en')
    expect(html).not.toContain('fw-h2-inl')
    expect(html.match(/Your problem is solved/g)?.length).toBe(2)
    expect(html).toContain('B-0405')
    expect(html).not.toContain('Page lost or damaged')
    expect(html).not.toContain('Damaged piece')
    expect(RAW.test(html), 'a raw code').toBe(false)
  })

  it('a changed design line reads its words once: no "The design changed:" in the words', () => {
    const html = draw(createElement(ForYouList, { items: [line('CHANGED_DESIGN', { words: 'The design changed: The chest logo is 2 cm bigger.' })], onOpen: () => undefined }), 'en')
    expect(html.match(/The design changed/g)?.length).toBe(1)
    expect(html).toContain('The chest logo is 2 cm bigger.')
  })
})

const askModel = (extra: Partial<AskCardModel> = {}): AskCardModel => ({ ask: flag({ callId: 'call-a', typeCode: 'ASK_LOGO', state: 'SOLVED' }), answer: null, answers: false, pending: null, speech: 'en-GB', ...extra })

describe('step 3 — the worker sees the answer (W-19: "you see Designer · Logo missing · Answered")', () => {
  for (const language of LANGUAGES) {
    it(`${language}: an answered ask stays on the basket with its green "Answered" chip`, () => {
      const html = draw(createElement(AskCardView, { model: askModel(), onAnswer: () => undefined }), language)
      expect(html).toContain('fw-h2-ask')
      expect(html).toContain(words(language, 'floor-help2', 'ask.to.DESIGNER'))
      expect(html).toContain(words(language, 'floor-help2', 'ask.code.ASK_LOGO'))
      expect(html).toMatch(/fw-h2-chip" data-tone="success"/)
      expect(html).toContain(words(language, 'floor-help2', 'ask.state.answered'))
      // nobody answers an answered ask again
      expect(html).not.toContain('fw-h2-actions')
    })
  }

  it('its words stand in its card ("Answer: …"), with no Read aloud there (the prototype has none); no second card', () => {
    const html = draw(createElement(AskCardView, { model: askModel({ answer: { callId: 'call-a', words: 'Use the logo of the 2026 file.', at: '2026-11-30T09:00:00.000Z' } }), onAnswer: () => undefined }), 'en')
    expect(html).toContain('fw-h2-ask-answer')
    expect(html).toContain('Answer:')
    expect(html).toContain('Use the logo of the 2026 file.')
    expect(html).not.toContain('An answer for you')
    expect(html).not.toContain('nds-floor-readaloud')
  })

  it('an older ask\'s answer (another call, or an older server with no call id) keeps its own "An answer for you" card', () => {
    const other = draw(createElement(AskCardView, { model: askModel({ ask: flag({ callId: 'call-b', typeCode: 'ASK_PATCH', state: 'SENT' }), answer: { callId: 'call-a', words: 'Use the logo of the 2026 file.', at: '2026-11-30T09:00:00.000Z' } }), onAnswer: () => undefined }), 'en')
    expect(other).toContain('An answer for you')
    expect(other).not.toContain('fw-h2-ask-answer')
    const older = draw(createElement(AskCardView, { model: askModel({ answer: { words: 'Use the logo of the 2026 file.', at: '2026-11-30T09:00:00.000Z' } }), onAnswer: () => undefined }), 'en')
    expect(older).toContain('An answer for you')
  })

  it('an open ask keeps today\'s look: Asked, and the team leader\'s On my way · Answered on a team leader\'s ask', () => {
    const html = draw(createElement(AskCardView, { model: askModel({ ask: flag({ callId: 'call-c', typeCode: 'ASK_TO_PATCH', state: 'SENT' }), answers: true }), onAnswer: () => undefined }), 'en')
    expect(html).toMatch(/fw-h2-chip" data-tone="warning"/)
    expect(html).toContain('On my way')
    expect(html).toContain('Answered')
  })

  it('the basket read carries the answer\'s ask id (optional: an older server sends none)', () => {
    const base = { flags: { first: false, late: null, problem: null, ask: { callId: 'call-a', typeCode: 'ASK_LOGO', state: 'SOLVED', minutes: 4, escalated: false, spot: null }, answer: { callId: 'call-a', words: 'Use the logo of the 2026 file.', at: '2026-11-30T09:00:00.000Z' } } }
    expect(basketReadSchema.parse(base).flags?.answer?.callId).toBe('call-a')
    expect(basketReadSchema.parse({ flags: { ...base.flags, answer: { words: 'x', at: '2026-11-30T09:00:00.000Z' } } }).flags?.answer?.callId).toBeUndefined()
  })
})

describe('the floor rule and the walls', () => {
  it('every button of a card is a FloorButton (48 px and more) and the new CSS uses logical properties only', () => {
    const css = readFileSync(join(HERE, 'home/view/home.css'), 'utf8')
    const ours = css.slice(css.indexOf('owr-s5-14'))
    expect(ours).not.toMatch(/(margin|padding|border)-(left|right)\b|(^|[^-\w])(left|right)\s*:/)
    expect(ours).toMatch(/\.fw-fy-picbtn \{[\s\S]*?min-width: 3\.5rem;[\s\S]*?min-height: 3\.5rem;/)
  })

  it('a card shows the customer\'s code at most, never a name of the customer, never a price', () => {
    const html = draw(createElement(ForYouList, { items: LEADER_LINES, onOpen: () => undefined, onAnswer: () => undefined }), 'en')
    expect(html).not.toMatch(/€|\bEUR\b|price/i)
  })
})
