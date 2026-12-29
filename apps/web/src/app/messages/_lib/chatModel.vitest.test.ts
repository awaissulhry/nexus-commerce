import { describe, expect, it } from 'vitest'
import type { ComposerDraft, MessageView, ThreadDetail } from '@nexus/shared/messages'
import { byDay, calledAs, calledFirst, chatNotice, firstName, joinMessages, refreshed } from './chatModel'
import { adoptDraft, fromDraft, pickedOf, STALE_FOR, readyWords, unsaved } from './draftModel'
import { aiHeld } from './ready'

const message = (id: string, at: string, over: Partial<MessageView> = {}) => ({ id, at, side: 'buyer', status: 'RECEIVED', ...over }) as MessageView
const detail = (id: string, messages: MessageView[], hasEarlier = false) => ({ thread: { id, hasEarlier }, messages, copy: { messages: messages.map((m) => ({ id: m.id })) } }) as unknown as ThreadDetail

describe('names', () => {
  it('a person has a first name, a shop name stays whole, nobody is "the buyer"', () => {
    expect([firstName('Test B.'), firstName('curva_prova'), firstName('Buyer')]).toEqual(['Test', null, null])
    expect([firstName('Buyer (name deleted)'), calledAs('Buyer (name deleted)'), calledFirst('Buyer (name deleted)')]).toEqual([null, 'the buyer', 'The buyer'])
    expect([calledAs('Test B.'), calledAs('curva_prova'), calledAs('Amazon customer'), calledFirst('Buyer'), calledFirst('curva_prova')]).toEqual(['Test', 'curva_prova', 'the buyer', 'The buyer', 'curva_prova'])
  })
})

describe('messages', () => {
  const now = new Date('2026-12-24T09:00:00Z')
  it('stand under their day, by the clock of the shop', () => {
    const groups = byDay([message('a', '2026-12-22T10:00:00Z'), message('b', '2026-12-23T23:30:00Z'), message('c', '2026-12-24T06:00:00Z')], now)
    expect(groups.map((g) => [g.words, g.messages.length])).toEqual([['Tuesday 22 December', 1], ['Today', 2]])
  })
  it('earlier ones go before; a fresh read keeps them', () => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id, i) => message(id, `2026-12-24T0${i}:00:00Z`))
    expect(joinMessages([a, b], [b, c]).map((m) => m.id)).toEqual(['a', 'b', 'c'])
    const next = refreshed(detail('t', [a, b, c]), detail('t', [b, c, d], true))
    expect(next.messages.map((m) => m.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(next.copy.messages.map((m) => m.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(next.thread.hasEarlier).toBe(false)
    expect(refreshed(detail('other', [a]), detail('t', [b])).messages).toHaveLength(1)
  })
  it('one notice above the box, the most important one', () => {
    const base = { thread: { deleted: false, kind: 'BUYER', purgedAt: null, snoozedUntil: null, clock: null, state: 'TO_ANSWER' }, composer: { route: 'EBAY', draft: null, held: null } }
    const notice = (thread: object, composer: object = {}) => chatNotice({ thread: { ...base.thread, ...thread }, composer: { ...base.composer, ...composer } } as never, now, () => 'tomorrow 09:00')
    expect(notice({})).toBeNull()
    expect(notice({ snoozedUntil: '2026-12-25T08:00:00Z' })).toMatchObject({ title: 'Snoozed: this chat comes back tomorrow 09:00.', action: 'wake' })
    expect(notice({ kind: 'SPAM', purgedAt: 'x' })?.tone).toBe('danger')
    // The name goes on Amazon's day; while its masked address is there, an answer goes out.
    expect(notice({ purgedAt: 'x', channel: 'AMAZON' }, { heldCode: 'PURGED' })).toMatchObject({ title: 'Name and address of this buyer are deleted.', words: 'Amazon asks for that 30 days after the delivery. The words of the chat stay.' })
    expect(notice({ purgedAt: 'x', channel: 'AMAZON' }, { heldCode: null })).toMatchObject({ title: 'The name of this buyer is deleted.', words: expect.stringContaining('You can still answer') })
    expect(notice({}, { draft: { by: 'RULE' } })?.title).toBe('This automatic message waits for your yes.')
    expect(notice({}, { route: 'ETSY' })?.title).toBe('Etsy lets nobody answer from outside.')
    // Only Amazon has a rule of 30 days; every other chat is cleaned after the time the shop chose.
    expect(notice({ purgedAt: 'x', channel: 'INSTAGRAM' }, { heldCode: 'PURGED' })?.words).toContain('Messages › Settings')
  })
  it('Instagram and Messenger: the window that closes, then only by hand, then nobody; WhatsApp is copied', () => {
    const at = (hours: number) => ({ kind: 'WINDOW', answerBy: new Date(now.getTime() + hours * 3_600_000).toISOString() })
    const notice = (thread: object, composer: object) => chatNotice({ thread: { deleted: false, kind: 'BUYER', purgedAt: null, snoozedUntil: null, clock: null, state: 'TO_ANSWER', ...thread }, composer: { draft: null, held: null, heldCode: null, ...composer } } as never, now, (iso) => iso.slice(0, 16))
    expect(notice({ clock: at(5) }, { route: 'INSTAGRAM' })?.title).toBe(`The Instagram window closes ${at(5).answerBy.slice(0, 16)}.`)
    expect(notice({ clock: at(5) }, { route: 'MESSENGER' })?.title).toContain('Messenger window')
    expect(notice({ clock: at(-6) }, { route: 'INSTAGRAM' })).toMatchObject({ tone: 'warning', title: `Only by hand now, until ${at(6 * 24 - 6).answerBy.slice(0, 16)}.` })
    // The write box says it, with the way out: not a second time above it.
    expect(notice({ clock: at(-150) }, { route: 'INSTAGRAM', heldCode: 'WINDOW_OVER', held: 'x' })).toBeNull()
    expect(notice({}, { route: 'WHATSAPP' })?.words).toContain('Copy and open WhatsApp')
  })
})

describe('the draft in the box', () => {
  const draft = (text: string, updatedAt: string, messageId = 'd1'): ComposerDraft => ({ messageId, text, textEn: null, language: 'it', by: 'PERSON', updatedAt })
  const T1 = '2026-12-24T09:00:01.000Z'
  const T2 = '2026-12-24T09:00:02.000Z'
  it('words nobody touched here follow the server; words being typed stay', () => {
    const state = adoptDraft(undefined, draft('one', T1), 'it', 0)
    expect(state).toMatchObject({ box: { text: 'one', textEn: '' }, draftId: 'd1' })
    expect(adoptDraft(state, draft('two', T2), 'it', 0).box.text).toBe('two')
    const typing = { ...state, box: { text: 'one and more', textEn: '' } }
    expect(adoptDraft(typing, draft('two', T2), 'it', 0)).toBe(typing)
  })
  it('an older read never takes back what was just saved', () => {
    const saved = { ...fromDraft(draft('new words', T2), 'it'), savedAt: 10_000 }
    expect(adoptDraft(saved, draft('old words', T1), 'it', 10_500)).toBe(saved)
    expect(adoptDraft(saved, null, 'it', 10_500)).toBe(saved)
    expect(adoptDraft(saved, null, 'it', 10_001 + STALE_FOR).box.text).toBe('')
  })
})

describe('the ready answer of a step on the size card', () => {
  const cancel = { text: 'Per favore annulli.', textEn: 'Please cancel.' }
  const keep = { text: 'Spediamo la M.', textEn: 'We ship M.' }
  it('fills an empty box, changes with the step, and never touches words of a person', () => {
    expect(readyWords({ text: '', textEn: '' }, [cancel, keep], cancel)).toEqual(cancel)
    expect(readyWords(cancel, [cancel, keep], keep)).toEqual(keep)
    expect(readyWords({ ...cancel, text: `${cancel.text} Grazie!` }, [cancel, keep], keep)).toBeNull()
    expect(readyWords({ text: 'Ciao', textEn: '' }, [cancel, keep], cancel)).toBeNull()
  })
  it('goes away with the card, and writes nothing when nothing changes', () => {
    expect(readyWords(cancel, [cancel], null)).toEqual({ text: '', textEn: '' })
    expect(readyWords(cancel, [cancel], cancel)).toBeNull()
    expect(readyWords({ text: '', textEn: '' }, [], null)).toBeNull()
  })
})

describe('the step that stands picked', () => {
  const steps = [{ id: 'swap', best: true, held: null, action: null }, { id: 'keep', best: false, held: null, action: 'RELEASE' }, { id: 'cancel', best: false, held: 'Not today.', action: 'CANCEL_ORDER' }]
  const card = { picked: null, steps } as never
  const kept = (over: object = {}) => ({ ...fromDraft({ messageId: 'd', text: 'Spediamo la M, grazie!', textEn: null, language: 'it', by: 'PERSON', updatedAt: '2026-12-24T10:00:00Z' }, 'it'), ...over })
  it('🔴 words kept with "Keep M and ship" bring that step back; kept words without a step pick none', () => {
    expect(pickedOf(card, null, null)).toBe('swap')
    expect(pickedOf(card, null, fromDraft(null, 'it'))).toBe('swap')
    expect(pickedOf(card, null, kept({ step: 'keep' }))).toBe('keep')
    expect(pickedOf(card, null, kept())).toBeNull()
    // An undone message says what it would have done; a step that is shut now is not picked.
    expect(pickedOf(card, null, kept({ action: 'RELEASE' }))).toBe('keep')
    expect(pickedOf(card, null, kept({ step: 'cancel' }))).toBeNull()
    // A press on the card wins; a box they emptied starts again.
    expect(pickedOf(card, 'swap', kept({ step: 'keep' }))).toBe('swap')
    expect(pickedOf(card, null, kept({ step: 'keep', box: { text: ' ', textEn: '' } }))).toBe('swap')
  })
  it('another step for the same kept words is kept too; ready words nobody touched are not', () => {
    expect(unsaved(kept())).toBe(false)
    expect(unsaved(kept({ step: 'keep' }))).toBe(true)
    expect(unsaved({ ...fromDraft(null, 'it'), step: 'keep' })).toBe(false)
  })
})

describe('why an AI button is grey', () => {
  it('the server says it; an answer without it is a "no"', () => {
    expect(aiHeld({ ai: { draft: null, translate: 'No key.' } }, 'draft')).toBeNull()
    expect(aiHeld({ ai: { draft: null, translate: 'No key.' } }, 'translate')).toBe('No key.')
    expect([aiHeld({}, 'draft'), aiHeld(null, 'draft')].every(Boolean)).toBe(true)
  })
})

