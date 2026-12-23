import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import en from '../../../../messages/en/floor-help2.json'
import it_ from '../../../../messages/it/floor-help2.json'
import { newestFirst, notesSpeech } from '../notes/model'
import { PHOTO_NOTE_KIND, photoHeld, photoNotePayload } from '../photo/model'
import { answerPayload, raisePayload } from './api'
import { askTypes, BASKET_ID, flag, helpRead, problemTypes } from './fixtures'
import {
  ASK_CODES,
  askStateKey,
  askTilesFor,
  askTakesIt,
  askTo,
  CARD_TONE,
  cardStateOf,
  cardWordsKey,
  leaderButtons,
  mediaHeld,
  mediaName,
  pendingAfter,
  pickOutcome,
  PROBLEM_CODES,
  raiseOutcome,
  spotPlace,
  spotShown,
  tilesOf,
  voiceSeconds,
  WINDOW_ASK_CODES,
  workerCanSolve,
  type PendingAnswer,
} from './model'

/** A word of the catalogue by its path (`card.state.TOLD`). */
const word = (catalogue: unknown, path: string): string => path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], catalogue) as string

const raised = (bundle: { id: string; code: string } | null, existing: boolean) => ({ kept: null, answer: { ok: true as const, value: { call: { id: 'call-9', status: 'SENT', bundle }, existing } } })

describe('owb-fl8 — the red card of a problem (Told → The team leader comes → Solved)', () => {
  it('walks Told → The team leader comes → Solved, and says "at the office" after its time only while nobody comes', () => {
    expect(cardStateOf(flag({ state: 'SENT' }))).toBe('TOLD')
    // Seen is not coming: the worker reads "Seen", and On my way still stands for who can come.
    expect(cardStateOf(flag({ state: 'SEEN' }))).toBe('SEEN')
    expect(cardStateOf(flag({ state: 'SEEN', escalated: true }))).toBe('OFFICE')
    expect(leaderButtons(flag({ state: 'SEEN' }))).toEqual(['ON_THE_WAY', 'SOLVED'])
    expect(cardStateOf(flag({ state: 'ON_THE_WAY' }))).toBe('COMES')
    expect(cardStateOf(flag({ state: 'SOLVED' }))).toBe('SOLVED')
    // The escalation job set `escalated`: the told call is at the office now …
    expect(cardStateOf(flag({ state: 'SENT', escalated: true }))).toBe('OFFICE')
    // … but someone on the way wins (the design's probState), and a solved one stays solved.
    expect(cardStateOf(flag({ state: 'ON_THE_WAY', escalated: true }))).toBe('COMES')
    expect(cardStateOf(flag({ state: 'SOLVED', escalated: true }))).toBe('SOLVED')
    expect(cardStateOf(flag({ state: 'CANCELLED' }))).toBeNull()
    expect(cardStateOf(null)).toBeNull()
  })

  it('says each state in words, the escalated one as "It is at the office now"; a lost page says "Told" as every kind (owb-fl-lm6)', () => {
    expect(word(en, cardWordsKey('TOLD'))).toBe('Told')
    // Who comes may be the technician or the inspector: the words name nobody they do not know.
    expect(word(en, cardWordsKey('COMES'))).toBe('Somebody comes')
    for (const words of [en, it_]) expect([word(words, 'problem.lead'), word(words, 'window.saved'), word(words, 'card.state.COMES')].join(' ')).not.toMatch(/team leader|capo squadra/i)
    expect(word(en, cardWordsKey('OFFICE'))).toBe('It is at the office now')
    expect(word(en, cardWordsKey('SOLVED'))).toBe('Solved')
    for (const state of ['TOLD', 'SEEN', 'COMES', 'OFFICE', 'SOLVED'] as const) expect(word(it_, cardWordsKey(state))).toBeTruthy()
    // Never colour alone: each state has a tone AND its icon and words on the card.
    expect(CARD_TONE).toEqual({ TOLD: 'warning', SEEN: 'info', COMES: 'info', OFFICE: 'danger', SOLVED: 'success' })
  })

  it('gives the team leader On my way while nobody comes, then Solved; the worker only Solved, and nothing on a solved call', () => {
    expect(leaderButtons(flag({ state: 'SENT' }))).toEqual(['ON_THE_WAY', 'SOLVED'])
    expect(leaderButtons(flag({ state: 'SENT', escalated: true }))).toEqual(['ON_THE_WAY', 'SOLVED'])
    expect(leaderButtons(flag({ state: 'ON_THE_WAY' }))).toEqual(['SOLVED'])
    expect(leaderButtons(flag({ state: 'SOLVED' }))).toEqual([])
    expect(workerCanSolve(flag({ state: 'SEEN' }))).toBe(true)
    expect(workerCanSolve(flag({ state: 'SOLVED' }))).toBe(false)
    expect(answerPayload('call-1', 'ON_THE_WAY')).toEqual({ callId: 'call-1', step: 'ON_THE_WAY' })
    // A person hurt: the end of the call says which press this screen knew; no other answer does.
    expect(answerPayload('call-1', 'SOLVED', '2026-01-05T08:00:00.000Z')).toEqual({ callId: 'call-1', step: 'SOLVED', sawPressAt: '2026-01-05T08:00:00.000Z' })
    expect(answerPayload('call-1', 'HERE', '2026-01-05T08:00:00.000Z')).toEqual({ callId: 'call-1', step: 'HERE' })
  })

  it('offers the place only where the read carries it, and puts the spot in the middle of its ninth', () => {
    expect(spotShown(flag())).toBe(false)
    expect(spotShown(flag({ spot: null }))).toBe(true)
    expect(spotShown(flag({ spot: 4 }))).toBe(true)
    expect(spotShown(null)).toBe(false)
    expect(spotPlace(0).left).toBeCloseTo(16.67)
    expect(spotPlace(0).top).toBeCloseTo(16.67)
    expect(spotPlace(4).left).toBeCloseTo(50)
    expect(spotPlace(4).top).toBeCloseTo(50)
    expect(spotPlace(8).left).toBeCloseTo(83.33)
  })
})

describe('owb-fl8 — one tap tells it', () => {
  // owr-s5-2 step 5a (D5; BASE owr-b-8): moved to the new truth — one open call per station + type + BASKET. The same basket twice
  // says "Already told for <its code>"; another basket's problem is its own call (a new call: told; two red cards, P/fplus.js).
  it('the same basket twice: "Already told for B-0431" (per basket); another basket\'s first tap is its own call: told', () => {
    const outcome = raiseOutcome(raised({ id: BASKET_ID, code: 'B-0431' }, true))
    expect(outcome).toEqual({ kind: 'already', callId: 'call-9', basketCode: 'B-0431' })
    expect(word(en, 'window.already').replace('{code}', 'B-0431')).toBe('Already told for B-0431. Here you see who comes.')
    // A new call (another basket, or this one's first): told.
    expect(raiseOutcome(raised({ id: BASKET_ID, code: 'B-0431' }, false))).toEqual({ kind: 'told', callId: 'call-9' })
    expect(raiseOutcome(raised({ id: 'another-bundle', code: 'B-0412' }, false))).toEqual({ kind: 'told', callId: 'call-9' })
    // An older server's per-station answer naming another basket still names that basket.
    expect(raiseOutcome(raised({ id: 'another-bundle', code: 'B-0412' }, true))).toEqual({ kind: 'already', callId: 'call-9', basketCode: 'B-0412' })
    // An open call about no basket (the tablet's Help screen): told.
    expect(raiseOutcome(raised(null, true))).toEqual({ kind: 'told', callId: 'call-9' })
  })

  it('keeps it on the phone with no network, under the client id of the try', () => {
    expect(raiseOutcome({ kept: { clientEventId: 'ev-1' }, answer: null })).toEqual({ kind: 'saved', clientEventId: 'ev-1' })
  })

  it('sends the type, the basket and its work order (the station and the person are the phone\'s session)', () => {
    expect(raisePayload('type-material', helpRead())).toEqual({ typeId: 'type-material', bundleId: BASKET_ID, workOrderId: '00000000-0000-4000-8000-00000000a001' })
  })
})

describe('a call is never held for a department pick; the pick comes only when the site had no station for it', () => {
  it('turns a NO_STATION refusal into the pick, in words: "Pick your department first."', () => {
    const refused = { kept: null, answer: { ok: false as const, problem: { kind: 'refused' as const, code: 'NO_STATION', message: 'No station', fix: null } } }
    expect(raiseOutcome(refused)).toEqual({ kind: 'department' })
    expect(word(en, 'window.noStation')).toBe('Pick your department first.')
    const other = { kept: null, answer: { ok: false as const, problem: { kind: 'refused' as const, code: 'TYPE_INACTIVE', message: 'Not active', fix: null } } }
    expect(raiseOutcome(other).kind).toBe('problem')
  })

  it('takes one station, lists several once, and says it in words when the department has none', () => {
    expect(pickOutcome({ station: { id: 's1', name: 'Cutting 1' }, choose: [] })).toEqual({ kind: 'taken' })
    expect(pickOutcome({ station: null, choose: [{ id: 's1', name: 'Cutting 1' }, { id: 's2', name: 'Cutting 2' }] })).toEqual({ kind: 'choose', stations: [{ id: 's1', name: 'Cutting 1' }, { id: 's2', name: 'Cutting 2' }] })
    expect(pickOutcome({ station: null, choose: [] })).toEqual({ kind: 'none' })
    expect(word(en, 'department.none')).toBe('This department has no station at this site. Ask the office to add one.')
  })
})

describe('owb-fl8 — the tiles and who answers an ask (settle 5)', () => {
  it('lists the site\'s ACTIVE types of the five problem codes in the design\'s order, never another code', () => {
    expect(tilesOf(problemTypes, PROBLEM_CODES)).toEqual([
      { code: 'MATERIAL', typeId: 'type-material' },
      { code: 'PAPER', typeId: 'type-paper' },
    ])
    expect(tilesOf([], PROBLEM_CODES)).toEqual([])
    expect(tilesOf(askTypes, ASK_CODES).map((tile) => tile.code)).toEqual(['ASK_LOGO', 'ASK_OTHER'])
  })

  it('fixes who answers by the code: logo, patch, unclear → designer; to the patch team, something else → team leader', () => {
    expect(ASK_CODES.map((code) => [code, askTo(code)])).toEqual([
      ['ASK_LOGO', 'DESIGNER'],
      ['ASK_PATCH', 'DESIGNER'],
      ['ASK_TO_PATCH', 'TEAM_LEADER'],
      ['ASK_UNCLEAR', 'DESIGNER'],
      ['ASK_OTHER', 'TEAM_LEADER'],
      // owr-s5-15: the locked basket's one-tap ask (P/core.js:388 `access`): the team leader's.
      ['ASK_ACCESS', 'TEAM_LEADER'],
    ])
    expect(askStateKey(flag({ state: 'SENT' }))).toBe('ask.state.asked')
    expect(askStateKey(flag({ state: 'ON_THE_WAY' }))).toBe('ask.state.taken')
    expect(askStateKey(flag({ state: 'SOLVED' }))).toBe('ask.state.answered')
    // owr-s5-f2 (FLOOR finish audit row 3; P fplus.js:50 ASK_STATE.cust): an OPEN ask the office passed to the customer
    expect(askStateKey({ ...flag({ state: 'ON_THE_WAY' }), withCustomer: true })).toBe('ask.state.customer')
    expect(askStateKey({ ...flag({ state: 'SENT' }), withCustomer: true })).toBe('ask.state.customer')
    expect(askStateKey({ ...flag({ state: 'SOLVED' }), withCustomer: true })).toBe('ask.state.answered')
    expect(askStateKey({ ...flag({ state: 'SENT' }), withCustomer: false })).toBe('ask.state.asked')
    // its words in the three languages of the phone (P fplus.js:30 withCust: 'With the customer', 'گاہک کے پاس')
    expect(word(en, 'ask.state.customer')).toBe('With the customer')
    expect(word(it_, 'ask.state.customer')).toBe('Dal cliente')
  })

  it('has words for every code in both languages (the floor shows its own words, never the code)', () => {
    for (const code of PROBLEM_CODES) expect([word(en, `problem.code.${code}`), word(it_, `problem.code.${code}`)].every(Boolean)).toBe(true)
    for (const code of ASK_CODES) expect([word(en, `ask.code.${code}`), word(it_, `ask.code.${code}`)].every(Boolean)).toBe(true)
  })
})

describe('owr-s5-15 — the locked basket\'s one-tap ask is never a tile of the Ask window', () => {
  it('the window lists the five needs only, even when the site sends its ASK_ACCESS type', () => {
    expect(WINDOW_ASK_CODES).toEqual(['ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'ASK_UNCLEAR', 'ASK_OTHER'])
    const withAccess = [...askTypes, { id: 'type-access', code: 'ASK_ACCESS', active: true, escalateAfterMinutes: null, to: 'TEAM_LEADER' as const }]
    expect(tilesOf(withAccess, WINDOW_ASK_CODES).map((tile) => tile.code)).toEqual(['ASK_LOGO', 'ASK_OTHER'])
  })

  it('Answered only: "I take it" stands on every ask but the locked basket\'s (P/fsteps.js:138)', () => {
    expect(askTakesIt('ASK_ACCESS')).toBe(false)
    for (const code of WINDOW_ASK_CODES) expect(askTakesIt(code), code).toBe(true)
  })

  it('names the need in the floor\'s words: "Let me work on this basket" (P/core.js:388), the Italian basket a "cesto"', () => {
    expect(word(en, 'ask.code.ASK_ACCESS')).toBe('Let me work on this basket')
    expect(word(it_, 'ask.code.ASK_ACCESS')).toMatch(/cesto/)
  })
})

describe('owr-s5-15 (lead 14\'s yes, W-19 (2)) — the Ask window shows the five under BOTH people; the ask goes to the one picked', () => {
  const five = ['ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'ASK_UNCLEAR', 'ASK_OTHER'].map((code) => ({ code, typeId: `type-${code.toLowerCase()}` }))

  it('under the Designer and under the Team leader: all five needs, each going to the one picked', () => {
    for (const whom of ['DESIGNER', 'TEAM_LEADER'] as const) {
      const tiles = askTilesFor(five, whom)
      expect(tiles.map((tile) => tile.code), whom).toEqual(['ASK_LOGO', 'ASK_PATCH', 'ASK_TO_PATCH', 'ASK_UNCLEAR', 'ASK_OTHER'])
      expect(tiles.every((tile) => tile.to === whom), whom).toBe(true)
    }
    // A problem tile is never an ask tile.
    expect(askTilesFor([...five, { code: 'DAMAGED', typeId: 'type-damaged' }], 'DESIGNER')).toHaveLength(5)
  })

  it('the send names the one picked (kept on the call); a problem names nobody', () => {
    expect(raisePayload('type-ask_logo', helpRead(), 'TEAM_LEADER')).toEqual({ typeId: 'type-ask_logo', bundleId: BASKET_ID, workOrderId: '00000000-0000-4000-8000-00000000a001', askTo: 'TEAM_LEADER' })
    expect(raisePayload('type-ask_other', helpRead(), 'DESIGNER')).toMatchObject({ askTo: 'DESIGNER' })
    expect(raisePayload('type-material', helpRead())).not.toHaveProperty('askTo')
  })

  it('who answers: the one picked (the call\'s `to`), else by the code (an older call); the locked basket\'s ask: the team leader', () => {
    expect(askTo('ASK_LOGO', 'TEAM_LEADER')).toBe('TEAM_LEADER')
    expect(askTo('ASK_OTHER', 'DESIGNER')).toBe('DESIGNER')
    expect(askTo('ASK_LOGO', null)).toBe('DESIGNER')
    expect(askTo('ASK_OTHER')).toBe('TEAM_LEADER')
    expect(askTo('ASK_ACCESS', 'DESIGNER')).toBe('TEAM_LEADER')
  })
})

describe('owb-fl8 — photo, voice and notes', () => {
  it('refuses the photo with no network, in words', () => {
    expect(photoHeld(false)).toBe('offline')
    expect(photoHeld(true)).toBeNull()
    expect(word(en, 'photo.offline')).toMatch(/^Needs the network/)
    expect(word(it_, 'photo.offline')).toMatch(/^Serve la rete/)
    expect(mediaHeld(false)).toBe('offline')
    expect(word(en, 'media.offline')).toBe('Needs the network')
  })

  it('sends the photo as today\'s floor note on the basket\'s work order, naming the uploaded file', () => {
    expect(PHOTO_NOTE_KIND).toBe('production.floorNote.post')
    // owr-s5-f4 (pin moved; row 8): the Photo button's own tile PHOTO ("Photo: Patch & print"), no longer OTHER.
    expect(photoNotePayload(helpRead(), 'file-1')).toEqual({ workOrderId: '00000000-0000-4000-8000-00000000a001', tileCode: 'PHOTO', fileIds: ['file-1'], bundleId: BASKET_ID })
  })

  // owr-s5-36 (look11 S5-19 (8); P fplus.js:212 fphoto `step: b.stage`): the note names the step the basket stands at, as the Operation
  // screen's note does, so the office's From the floor titles the photo by its step; no step known → none.
  it('names the step the basket stands at (its place), as the Operation screen\'s note; no place or no step → no operation', () => {
    const operationId = '00000000-0000-4000-8000-00000000b001'
    // owr-s5-f4 (pin moved; row 8): tile PHOTO.
    expect(photoNotePayload({ ...helpRead(), place: { operationId } }, 'file-1')).toEqual({ workOrderId: '00000000-0000-4000-8000-00000000a001', tileCode: 'PHOTO', fileIds: ['file-1'], bundleId: BASKET_ID, workOrderOperationId: operationId })
    expect(photoNotePayload({ ...helpRead(), place: { operationId: null } }, 'file-1')).not.toHaveProperty('workOrderOperationId')
    expect(photoNotePayload({ ...helpRead(), place: null }, 'file-1')).not.toHaveProperty('workOrderOperationId')
  })

  it('names a file by the basket and the time, never a person; a voice note is 1 to 120 seconds', () => {
    expect(mediaName('B-0431', 'photo', new Date('2026-11-28T09:05:07.000Z'), 'image/jpeg')).toBe('B-0431-photo-20261128090507.jpg')
    expect(mediaName('B-0431', 'voice', new Date('2026-11-28T09:05:07.000Z'), 'audio/webm;codecs=opus')).toBe('B-0431-voice-20261128090507.webm')
    expect(voiceSeconds(7.4, 60)).toBe(7)
    expect(voiceSeconds(Number.POSITIVE_INFINITY, 12)).toBe(12)
    expect(voiceSeconds(0, 0)).toBe(1)
    expect(voiceSeconds(400, 60)).toBe(120)
  })

  it('shows the office\'s notes newest first and reads them aloud in that order', () => {
    const notes = [
      { at: '2026-11-27T08:00:00.000Z', words: 'Old note', fileIds: [] },
      { at: '2026-11-28T08:00:00.000Z', words: 'New note', fileIds: ['f'] },
      { at: 'not a time', words: 'Unreadable time', fileIds: [] },
    ]
    expect(newestFirst(notes).map((note) => note.words)).toEqual(['New note', 'Old note', 'Unreadable time'])
    expect(notesSpeech(notes)).toBe('New note. Old note. Unreadable time')
  })
})

/**
 * Fix round 21 Dec (FR-5, R3 #3 FLR-04 + F3): after Solved the problem card drew the OLD read again for ~0.4 s ("Told", On my way and Solved
 * live, no ticks) — the answer saved on the phone was dropped the moment the office recorded it, before the read again had landed. Now the
 * answer stays until a NEWER read has arrived (pendingAfter: pure; the hook usePendingAnswer of the problem card, the ask card, the leader's
 * buttons and the leader's For you uses it).
 */
describe('fix round 21 Dec (FR-5) — the answer stays on the card until a newer read has arrived', () => {
  const OLD_READ = helpRead()
  const NEW_READ = helpRead()
  const saved: PendingAnswer<typeof OLD_READ> = { step: 'SOLVED', callId: 'call-1', clientEventId: 'evt-1', ticks: 'saved', recordedOn: null }

  it('saved and sent: kept, its ticks follow the queue; nothing read again yet', () => {
    expect(pendingAfter(saved, 'saved', OLD_READ)).toEqual({ pending: saved, reRead: false })
    // the same object back when nothing changed (a React state keeps it: no render loop)
    expect(pendingAfter(saved, 'saved', OLD_READ).pending).toBe(saved)
    expect(pendingAfter(saved, 'sending', OLD_READ)).toEqual({ pending: { ...saved, ticks: 'sending' }, reRead: false })
  })

  it('recorded + the same read: the answer STAYS (that read was taken before it), and the card is read again once', () => {
    const first = pendingAfter(saved, 'recorded', OLD_READ)
    expect(first.reRead).toBe(true)
    expect(first.pending).toEqual({ ...saved, ticks: 'recorded', recordedOn: { read: OLD_READ } })
    const again = pendingAfter(first.pending!, 'recorded', OLD_READ)
    expect(again).toEqual({ pending: first.pending, reRead: false })
    expect(again.pending).toBe(first.pending)
  })

  it('recorded + a NEW read: the answer is gone (the new read draws it); no second read again', () => {
    const recorded = pendingAfter(saved, 'recorded', OLD_READ).pending!
    expect(pendingAfter(recorded, 'recorded', NEW_READ)).toEqual({ pending: null, reRead: false })
    // reads are told apart by what they are (each read is a new value), never by their content
    expect(OLD_READ).toEqual(NEW_READ)
    expect(OLD_READ).not.toBe(NEW_READ)
  })

  it('a read that landed while the answer was still on its way ends nothing: only one after "recorded" does', () => {
    const sending = pendingAfter(saved, 'sending', OLD_READ).pending!
    expect(pendingAfter(sending, 'sending', NEW_READ).pending).toBe(sending)
    const recorded = pendingAfter(sending, 'recorded', NEW_READ).pending!
    expect(recorded.recordedOn).toEqual({ read: NEW_READ })
    expect(pendingAfter(recorded, 'recorded', NEW_READ).pending).toBe(recorded)
  })

  it('refused: the answer stays with its refusal (and the card is read again once), whatever the read', () => {
    const refused = pendingAfter(saved, 'refused', OLD_READ)
    expect(refused).toEqual({ pending: { ...saved, ticks: 'refused' }, reRead: true })
    expect(pendingAfter(refused.pending!, 'refused', NEW_READ)).toEqual({ pending: refused.pending, reRead: false })
    // a refusal that passed later (sent again by the queue): recorded — read again, then gone with the next read
    const passed = pendingAfter(refused.pending!, 'recorded', NEW_READ)
    expect(passed.reRead).toBe(true)
    expect(pendingAfter(passed.pending!, 'recorded', helpRead()).pending).toBeNull()
  })

  it('a null read (the leader\'s team not read yet) is held as a read too', () => {
    const team: PendingAnswer<null | { readonly at: number }> = { ...saved, recordedOn: null }
    const recorded = pendingAfter(team, 'recorded', null).pending!
    expect(recorded.recordedOn).toEqual({ read: null })
    expect(pendingAfter(recorded, 'recorded', null).pending).toBe(recorded)
    expect(pendingAfter(recorded, 'recorded', { at: 1 }).pending).toBeNull()
  })

  it('the three cards and the leader\'s For you hand their read to the hook', () => {
    const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(src('./ProblemCard.tsx')).toContain('export function usePendingAnswer<R>(onChanged: (() => void) | undefined, read: R) {')
    expect(src('./ProblemCard.tsx')).toContain('const { pending, answer } = usePendingAnswer(onChanged, read)')
    expect(src('./AskCard.tsx')).toContain('const { pending, answer } = usePendingAnswer(onChanged, read)')
    expect(src('./CallAnswerButtons.tsx')).toContain('const { pending, answer } = usePendingAnswer(onChanged, read)')
    expect(src('../../leader/LeaderHome.tsx')).toContain('const { pending, answer } = usePendingAnswer(read, team)')
  })
})
