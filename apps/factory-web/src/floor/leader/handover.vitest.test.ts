import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HANDOVER_LIMITS } from '@nexus/factory-domain/production/dispatch/handover'
import { CATALOGUE, messagesFor } from '../../lib/i18n/messages'
import { LOCALES } from '../../lib/i18n/locales'
import { I18nProvider } from '../../lib/i18n/provider'
import { FLOOR_NAMESPACES } from '../tasks/routes'
import { meJobsOf } from '../me/model'
import { HAND_ICON, HAND_NS, HAND_TOPICS, handHeld, handPayload, handTopicsOf, NEW_HAND, toggleHandTopic, type HandDraft } from './handover'
import { HandoverBody } from './view/HandoverWindowView'
import type { BasketTeam } from '../basket/api'
import { FRAME, STITCHING } from '../basket/fixtures'
import { deptOf } from '../basket/model'
import { loadOf, teamNumbersOf } from './model'
import { LeaderHomeView, type LeaderHomeViewModel } from './view/LeaderHomeView'

/**
 * owr-s5-6 steps 2 and 3 (written, run at the end: the Owner's rule) — the team leader's handover WINDOW (design P/fplus.js fplusModal 'fhand',
 * HAND_T, fhandSave) and the Line view tile leaving the phone's Me (F7):
 *   the window   "What must the next shift know?", the 6 topic tiles in the design's order (Problems · Half done · Machines · Material ·
 *                Quality · Other), two a row, each its own icon; a tile that is on is pressed with a ✓; Voice beside ONE line of words;
 *                Save the note held until a topic or words (and with a voice note but no network) — owr-s5-16 (look W-90): strong from
 *                the start, its words say why (a tap says it under it); "A few words" has the focus when the window opens
 *   the note     the team's line, the topics, the words (none: null); the shift is the server's
 *   F7           Line view is not a tile of the phone's Me; Call for help and Report an incident stay (the safety walk fix #2257)
 * Every word in en AND it; the namespace is a floor catalogue (Urdu drafts allowed).
 */

const draw = (element: ReactElement, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket', 'floor-machine', HAND_NS]) }, element))
const STEP = { recording: false, busy: false, failed: null }
const body = (draft: HandDraft, extra: { readonly online?: boolean; readonly busy?: boolean; readonly failed?: string | null } = {}) =>
  draw(createElement(HandoverBody, { draft, step: { ...STEP, busy: extra.busy ?? false, failed: extra.failed ?? null }, online: extra.online ?? true, onAction: () => undefined }))
/** The Save button's tag (the big purple button at the end). */
const saveTag = (html: string) => {
  const at = html.lastIndexOf('<button', html.indexOf('Save the note'))
  return html.slice(at, html.indexOf('>', at) + 1)
}

describe('the handover window (F3)', () => {
  it('the words, then the 6 tiles in the design\'s order, then Voice beside one line of words, then Save', () => {
    const html = body(NEW_HAND)
    const order = ['What must the next shift know?', 'Problems', 'Half done', 'Machines', 'Material', 'Quality', 'Other', 'Voice', 'A few words', 'Save the note'].map((word) => html.indexOf(word))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    // owr-s5-18: count the tile CLASS, not the text "fw-hand-tile" (the group's own class `fw-hand-tiles` holds it too: 7 hits, 6 tiles).
    // P/fplus.js:165 fhand: six buttons in ONE group (`.acts2 c2`), no other tile.
    const tiles = [...html.matchAll(/<(\w+)[^>]*\bclass="([^"]*)"/g)].filter((tag) => tag[2]!.split(/\s+/).includes('fw-hand-tile'))
    expect(tiles.map((tag) => tag[1])).toEqual(['button', 'button', 'button', 'button', 'button', 'button'])
    expect(html.split('class="fw-hand-tiles"').length - 1).toBe(1)
    expect(HAND_TOPICS).toEqual(['PROBLEMS', 'HALF_DONE_BUNDLES', 'MACHINES', 'MATERIAL', 'QUALITY', 'OTHER'])
    expect(HAND_ICON).toEqual({ PROBLEMS: 'alert', HALF_DONE_BUNDLES: 'hourglass', MACHINES: 'sliders', MATERIAL: 'layers', QUALITY: 'shield', OTHER: 'more' })
  })

  it('owr-s5-16 (look W-90; P fhandSave): Save stands strong with nothing picked — its words say why, nothing is held; a tile on is pressed; a voice note with no network says why too', () => {
    expect(handHeld(NEW_HAND, true)).toBe('empty')
    expect(saveTag(body(NEW_HAND))).not.toContain('aria-disabled')
    expect(saveTag(body(NEW_HAND))).toContain('aria-description="Pick a topic or write a few words."')
    const topic = toggleHandTopic(NEW_HAND, 'MACHINES')
    expect(handHeld(topic, true)).toBeNull()
    expect(saveTag(body(topic))).not.toContain('aria-disabled')
    expect(saveTag(body(topic))).not.toContain('aria-description')
    expect(body(topic)).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*Machines/)
    expect(toggleHandTopic(topic, 'MACHINES').topics).toEqual([])
    const words: HandDraft = { ...NEW_HAND, text: '  Needle 3 is slow.  ' }
    expect(handHeld(words, true)).toBeNull()
    expect(handHeld({ ...NEW_HAND, text: '   ' }, true)).toBe('empty')
    expect(handHeld({ ...NEW_HAND, text: 'x'.repeat(HANDOVER_LIMITS.text + 1) }, true)).toBe('long')
    const voice: HandDraft = { ...topic, voice: { blob: new Blob(['made-up']), seconds: 9 } }
    expect(handHeld(voice, false)).toBe('voiceOffline')
    expect(handHeld(voice, true)).toBeNull()
    expect(saveTag(body(voice, { online: false }))).toContain('aria-description="A voice note needs the network."')
    // Saving: the one held state (its words "Saving…").
    expect(saveTag(body(topic, { busy: true }))).toContain('aria-disabled="true"')
    // The words field takes the focus when the window opens (the DS Modal focuses `data-autofocus`).
    expect(body(NEW_HAND)).toMatch(/<input[^>]*id="fw-hand-words"[^>]*data-autofocus|<input[^>]*data-autofocus[^>]*id="fw-hand-words"/)
  })

  it('Voice: offline it is held; a taken voice note is pressed (a tap takes it out again)', () => {
    expect(body(NEW_HAND, { online: false })).toMatch(/fw-hand-voice[^"]*"[^>]*aria-disabled="true"/)
    const taken = body({ ...NEW_HAND, voice: { blob: new Blob(['made-up']), seconds: 9 } })
    expect(taken).toMatch(/fw-hand-voice[^"]*"[^>]*aria-pressed="true"/)
  })

  it('a failed save says why under the words', () => {
    expect(body(NEW_HAND, { failed: 'The note could not be saved. Try again.' })).toContain('The note could not be saved. Try again.')
  })

  it('the note: the team\'s line, the topics, the words trimmed (none: null); the read\'s topics known ones only, in order', () => {
    expect(handPayload('line-1', { topics: ['QUALITY', 'PROBLEMS'], text: '  Watch the zips.  ', voice: null })).toEqual({ lineId: 'line-1', topics: ['QUALITY', 'PROBLEMS'], text: 'Watch the zips.' })
    expect(handPayload('line-1', { topics: ['OTHER'], text: '  ', voice: null })).toEqual({ lineId: 'line-1', topics: ['OTHER'], text: null })
    expect(handTopicsOf(['OTHER', 'MADE_UP', 'PROBLEMS'])).toEqual(['PROBLEMS', 'OTHER'])
  })

  it('every word in en and it; the window in Italian draws no key', () => {
    const en = CATALOGUE.en[HAND_NS] ?? {}
    for (const locale of LOCALES) expect(Object.keys(CATALOGUE[locale][HAND_NS] ?? {}).sort()).toEqual(Object.keys(en).sort())
    expect(FLOOR_NAMESPACES).toContain(HAND_NS)
    const it = draw(createElement(HandoverBody, { draft: NEW_HAND, step: STEP, online: true, onAction: () => undefined }), 'it')
    expect(it).toContain('Cosa deve sapere il turno successivo?')
    expect(it).not.toMatch(/(?:^|[\s>"])(?:topic|held|voice|few|save)\.[a-zA-Z_]+/)
  })
})

describe('the Line view tile leaves the phone\'s Me (F7)', () => {
  it('lineview is not on Me; help and incident are behind the red Help', () => {
    expect(meJobsOf(['help', 'incident', 'lineview'])).toEqual([])
  })
})

// ---- the note on the leader's home (P/fplus.js handCard): topic chips with their icons, Voice, the words, Seen; the button opens the window ----

const NOTE_TEAM: BasketTeam = {
  team: { id: 'team-1', name: 'Team Noor', picture: null, lineId: 'line-1' },
  numbers: { working: 0, waiting: 0, late: 0, problem: 0 },
  forYou: [],
  orders: [],
  people: [],
  missing: 0,
  missingSet: false,
  ask: null,
  doneToday: 0,
  handover: { id: 'note-1', writtenAt: '2026-11-30T06:00:00.000Z', topics: ['MACHINES', 'PROBLEMS', 'MADE_UP'], text: 'Needle 3 is slow.', voice: { fileId: 'file-7' } },
}
const homeModel = (extra: Partial<LeaderHomeViewModel> = {}): LeaderHomeViewModel => ({
  frame: FRAME,
  pick: { current: deptOf(STITCHING, 'en'), open: false, departments: [deptOf(STITCHING, 'en')!], stations: null, problem: null, busy: false },
  part: 'team',
  state: 'ready',
  team: NOTE_TEAM,
  numbers: teamNumbersOf(NOTE_TEAM),
  filter: null,
  forYou: [],
  groups: [],
  total: 0,
  readAt: 0,
  people: [],
  load: loadOf(NOTE_TEAM),
  asks: 0,
  chain: null,
  canHandover: true,
  locale: 'en',
  ...extra,
})
const home = (model: LeaderHomeViewModel) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-basket', 'floor-board', HAND_NS]) }, createElement(LeaderHomeView, { model, onAction: () => undefined })))

describe('the handover note on the leader\'s home (F3)', () => {
  it('the purple card: its topics in the design\'s order with their words, the Voice chip (a 48 px button that plays it), the words', () => {
    const html = home(homeModel())
    expect(html.indexOf('Problems')).toBeGreaterThan(0)
    expect(html.indexOf('Problems')).toBeLessThan(html.indexOf('Machines'))
    expect(html).not.toContain('MADE_UP')
    expect(html).toMatch(/fw-hand-play[^"]*"[^>]*aria-label="Play the voice note"/)
    expect(html.indexOf('Machines')).toBeLessThan(html.indexOf('Play the voice note'))
    expect(html).toContain('Needle 3 is slow.')
    // ONE "Handover note" button opens the window (no old Line view page).
    expect(html).toContain('Handover note')
  })

  it('no network: the Voice chip is held with its reason; no voice: no chip', () => {
    expect(home(homeModel({ voiceHeld: 'Needs the network' }))).toMatch(/fw-hand-play[^"]*"[^>]*aria-disabled="true"/)
    expect(home(homeModel({ team: { ...NOTE_TEAM, handover: { ...NOTE_TEAM.handover!, voice: null } } }))).not.toContain('fw-hand-play')
  })

  it('after a save the Team part says "Saved. The next leader sees it first." (a status line); a leader without the right or a team without a line has no button', () => {
    expect(home(homeModel({ handoverSaid: { words: 'Saved. The next leader sees it first.', tone: 'success' } }))).toMatch(/role="status"[^>]*>Saved\. The next leader sees it first\./)
    const without = home(homeModel({ canHandover: false }))
    expect(without.split('Handover note').length - 1).toBe(1)
  })
})
