import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import en from '../../../messages/en/floor-help2.json'
import { PROFILE_PATH, SUGGESTION_KIND, profileSchema } from './api'
import { readFileSync } from 'node:fs'
import { mayQueueSuggestion, meJobsOf, NEW_SUGGESTION, roleOf, suggestionHeld, suggestionPayload } from './model'
import { myRecordOf } from './record'
import { DEFAULT_SETTINGS, floorSettings, readSettings, resetFloorSettings, setFloorSetting, SETTINGS_KEY } from './settings'
import { MeView, type MeModel } from './view/MeView'
import type { Department } from '../../lib/department/model'

const word = (path: string): string => path.split('.').reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], en) as string

describe('owb-fl8 — Tell the office', () => {
  it('sends a suggestion "without my name" with withName:false and nothing that names the worker', () => {
    const payload = suggestionPayload({ kind: 'WRONG', words: '  The light at table 3 is broken.  ', voice: null }, false, null)
    expect(payload).toEqual({ kind: 'WRONG', words: 'The light at table 3 is broken.', withName: false })
    expect(Object.keys(payload)).not.toContain('workerId')
    expect(Object.keys(payload)).not.toContain('employeeId')
    expect(suggestionPayload({ kind: 'IDEA', words: '', voice: null }, true, 'file-9')).toEqual({ kind: 'IDEA', voiceFileId: 'file-9', withName: true })
  })

  it('never lets a suggestion without the name wait on the phone; a named one may (server B: ANON_ONLINE)', () => {
    expect(mayQueueSuggestion(false)).toBe(false)
    expect(mayQueueSuggestion(true)).toBe(true)
    const draft = { kind: 'THANKS' as const, words: '', voice: null }
    expect(suggestionHeld(draft, false, false)).toBe('anonOffline')
    expect(suggestionHeld(draft, false, true)).toBeNull()
    expect(word('tell.held.anonOffline')).toBe('A message without your name goes only when the network is there.')
    // The office has no page that reads these notes yet: the words say what is true (kept), never that somebody got it.
    expect(word('tell.sent')).toBe('Saved.')
    expect(SUGGESTION_KIND).toBe('floor.suggestion')
  })

  it('asks what it is about first; an idea or a wrong thing says what; a thank you may go alone; a voice note needs the network', () => {
    expect(suggestionHeld(NEW_SUGGESTION, true, true)).toBe('kind')
    expect(suggestionHeld({ kind: 'IDEA', words: ' ', voice: null }, true, true)).toBe('empty')
    expect(suggestionHeld({ kind: 'THANKS', words: '', voice: null }, true, false)).toBeNull()
    const voice = { blob: new Blob(['x'], { type: 'audio/webm' }), seconds: 4 }
    expect(suggestionHeld({ kind: 'IDEA', words: '', voice }, true, true)).toBeNull()
    expect(suggestionHeld({ kind: 'IDEA', words: '', voice }, false, true)).toBe('voiceOffline')
  })
})

describe('owb-fl8 — the Me page', () => {
  it('reads the profile from its own route (GET /floor/me stays the operator FloorApp reads)', () => {
    expect(PROFILE_PATH).toBe('/floor/me/profile')
    const parsed = profileSchema.parse({ subject: 'WORKER', team: { id: 't1', name: 'Team Blue' }, leader: { name: null }, departments: [{ id: 'd2', number: 2, name: 'Cutting', shortName: 'Cutting', tone: 'orange', icon: 'scissors', nameI18n: null }], departmentsFrom: 'SKILLS', doneToday: null, locale: 'en', floorLocales: ['it', 'en'] })
    expect(parsed.team?.name).toBe('Team Blue')
    expect(parsed.leader?.name).toBeNull()
  })

  it('says worker or team leader by today\'s right, never a score', () => {
    expect(roleOf(['floor.work', 'floor.lead'])).toBe('LEADER')
    expect(roleOf(['floor.work'])).toBe('WORKER')
  })

  // owr-s5-4 F6: moved from the count (onRecord) to the rows — the same rule: this person's, never a discarded one (me/record.vitest).
  it('My record holds this person\'s actions on this phone (waiting, refused, recorded), never a discarded one or another\'s', () => {
    const item = (workerId: string, state: string, at: string) => ({ clientEventId: `${workerId}-${state}`, kind: 'production.scan.report', payload: { code: 'B-0405' }, occurredAt: at, workerId, state, refusal: null }) as never
    const rows = myRecordOf([item('w1', 'waiting', '2026-11-30T08:00:00Z'), item('w1', 'recorded', '2026-11-30T09:00:00Z'), item('w1', 'refused', '2026-11-30T10:00:00Z'), item('w1', 'discarded', '2026-11-30T11:00:00Z'), item('w2', 'recorded', '2026-11-30T12:00:00Z')], 'w1')
    expect(rows.map((row) => row.id)).toEqual(['w1-refused', 'w1-recorded', 'w1-waiting'])
    expect(myRecordOf([item('w1', 'waiting', '2026-11-30T08:00:00Z')], null)).toEqual([])
  })

})

describe('owb-fl8 — Large words and Sound live on this phone only', () => {
  afterEach(() => resetFloorSettings())

  it('reads a broken or missing value as the default (sound on, normal words)', () => {
    expect(readSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(readSettings('{not json')).toEqual(DEFAULT_SETTINGS)
    expect(readSettings('{"large":true,"sound":false}')).toEqual({ large: true, sound: false })
  })

  it('keeps a change in the device storage and nowhere else; a failing storage keeps it for this visit', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    expect(setFloorSetting('large', true, storage)).toEqual({ large: true, sound: true })
    expect(JSON.parse(kept.get(SETTINGS_KEY)!)).toEqual({ large: true, sound: true })
    resetFloorSettings()
    const broken = { getItem: () => null, setItem: () => { throw new Error('blocked') } }
    expect(setFloorSetting('sound', false, broken)).toEqual({ large: false, sound: false })
    expect(floorSettings(broken)).toEqual({ large: false, sound: false })
  })
})

describe('owb-fl-lm1 — the Me page as the prototype draws it', () => {
  const model: MeModel = {
    name: 'Omar Operator',
    role: 'WORKER',
    profile: { team: { id: 't-1', name: 'Team Tilde' }, leader: { name: 'Tilde Team-leader', self: false }, departments: [], floorLocales: ['en', 'ur'] },
    state: 'ready',
    departments: [],
    department: null,
    languageName: 'English',
    settings: { large: false, sound: true },
    record: [],
    // owr-s5-6 (F7): the Line view tile left the phone's Me; a job the Me keeps (Call for help) stands in its place.
    jobs: ['help'],
  }
  const draw = (element: ReturnType<typeof createElement>) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-help2']) }, element))

  it('in order: the card, My day (three tiles, only you), Settings (Language, Large words, Sound), Tell · Change person, the jobs, My record; no test switch', () => {
    const html = draw(createElement(MeView, { model, onAction: () => undefined }))
    const order = ['Omar Operator', 'Team Tilde', 'My day', 'Started', 'Problems', 'Only you see this.', 'Settings', 'English', 'Large words', 'Sound and vibration', 'Tell the office', 'Change person', 'Call for help', 'My record', 'Nothing yet. Your scans show here.'].map((word) => html.indexOf(word))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(html).not.toContain('network')
    expect(html).not.toContain('My day is for your eyes only')
  })

  it('owb-fl-lm6 row 14 + owb-fl-safety: the phone\'s Me leaves out Clock in & out and My day\'s job, and keeps Call for help and Report an incident (safety, the Owner 2026-11-29)', () => {
    // owr-s5-6 (F7): Line view leaves the phone's Me too (the handover note is the window on the leader's home).
    expect(meJobsOf(['clock', 'myday', 'help', 'incident', 'lineview'])).toEqual(['help', 'incident'])
    expect(meJobsOf(['lineview'])).toEqual([])
    expect(meJobsOf(['clock', 'myday', 'help', 'incident'])).toEqual(['help', 'incident'])
    expect(meJobsOf(['clock', 'myday'])).toEqual([])
    const html = draw(createElement(MeView, { model: { ...model, jobs: meJobsOf(['clock', 'myday', 'help', 'incident']) }, onAction: () => undefined }))
    expect(html).not.toContain('Clock in')
    expect(html).toContain('Call for help')
    expect(html).toContain('Report an incident')
    // the jobs stand after Tell the office · Change person, before My record (the page's order)
    expect(html.indexOf('Change person')).toBeLessThan(html.indexOf('Call for help'))
    expect(html.indexOf('Call for help')).toBeLessThan(html.indexOf('Report an incident'))
    expect(html.indexOf('Report an incident')).toBeLessThan(html.indexOf('My record'))
  })

  it('owb-fl-lm6 row 14: the tiles are half tiles, two a row — an odd last one (Sound and vibration) does not take the whole row', () => {
    const css = readFileSync(new URL('./me.css', import.meta.url), 'utf8')
    expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 1fr));')
    expect(css).not.toContain(':last-child:nth-child(odd)')
  })

  // owr-s5-16 (look W-84, W-91; P/floor.js floorMe, P/fplus.js:103 fNet, P css v2 `.acts2.c2`, `.fl .tchip`).
  it('owr-s5-16: Me draws no no-network line of its own (the prototype\'s is ONE line in the foot of every floor page, the frame\'s)', () => {
    const html = draw(createElement(MeView, { model: { ...model, record: [] }, onAction: () => undefined }))
    expect(html).not.toContain('No network')
    expect(html).not.toContain('Saved here') // pin moved (fix round 21 Dec, FR-4 R3 #11): true on a tablet and on a phone
    for (const gone of ['waiting_one', 'waiting_other', 'offline_one', 'offline_other']) expect((en.me as Record<string, unknown>)[gone]).toBeUndefined()
  })

  it('owr-s5-16: on a PC Me runs the whole width (no cap) and keeps two settings a row (no three-a-row auto-fit)', () => {
    const css = readFileSync(new URL('./me.css', import.meta.url), 'utf8')
    const page = css.slice(css.indexOf('.fw-me {'), css.indexOf('}', css.indexOf('.fw-me {')))
    expect(page).not.toContain('max-width')
    expect(page).not.toContain('margin-inline: auto')
    expect(css).not.toContain('auto-fit')
  })

  it('owr-s5-16: the team chip\'s words stand at the chips\' size (14 px, semibold), so they grow with Large words', () => {
    const css = readFileSync(new URL('./me.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-me .fw-ppic-chip {\n  font-size: 14px;\n  font-weight: var(--nds-font-weight-semibold);\n}')
  })

  it('owr-s5-16: "I can work in" stays — the prototype draws it too for a person with departments (P/floor.js:99)', () => {
    const cutting: Department = { no: 2, tone: 'orange', icon: 'scissors', name: 'Cutting', shortName: 'Cutting', id: 'd-2' }
    const html = draw(createElement(MeView, { model: { ...model, departments: [cutting] }, onAction: () => undefined }))
    expect(html).toContain(word('me.canWork'))
    expect(html.indexOf(word('me.canWork'))).toBeLessThan(html.indexOf('My day'))
    expect(draw(createElement(MeView, { model, onAction: () => undefined }))).not.toContain(word('me.canWork'))
  })

})
