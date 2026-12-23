import { describe, expect, it } from 'vitest'
import { anonymousRefusal, ANONYMOUS_KINDS, INCIDENT_LIMITS, KIND_WORDS, reportRefusal } from '@nexus/factory-domain/safety/incidents/rules'
import { QUEUED_ACTIONS } from '@nexus/factory-domain/floor-sync/kinds'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { EmergencyBanner, type HelpButton } from './view/IncidentParts'
import { LOCALES } from '../../../lib/i18n/locales'
import { whatKeyOf } from '../../queue/actions'
import { FLOOR_PAGES } from '../../moves'
import { INCIDENT_PAGE } from '../machine/depth'
import { FLOOR_NAMESPACES, TASK_ROUTES } from '../routes'
import { HURT_TILE, hurtFirst, type HelpStation } from '../help/api'
import { hurtWaiting, pressHurt } from '../help/hurt'
import { sendPayload } from '../help/model'
import { offerIncident, takeIncidentOffer } from './handoff'
import {
  EMPTY_DRAFT,
  hurtCallOf,
  isKnownRefusal,
  KINDS,
  kindPicked,
  KNOWN_REFUSALS,
  mayGoWithoutName,
  nextUpload,
  offeredWhere,
  outsideHeld,
  peopleAsked,
  personHeld,
  photoHeld,
  photoName,
  PHOTOS_MAX,
  QUEUED_KIND,
  queuedPayload,
  reportBody,
  sendHeld,
  sendsWithoutName,
  whereId,
  whereTiles,
  workerHeld,
  type IncidentDraft,
  type PersonDraft,
} from './model'

/**
 * SCR-230's rules (B-W2b-137): someone hurt first, three taps, without a name only where the API allows it and never queued,
 * the body the API reads (B-W2b-125's floorReportBody), photos and people, the call for help, and the wiring (tile, route,
 * catalogue, the machine report's hook).
 */

const SEW = { code: 'SEW-02', name: 'Cucitura 2' }
const MACHINES = [{ id: 'm1', assetNumber: 'SEW-21' }]
const AREAS = [{ id: 'a1', code: 'CUC', name: 'Cucitura' }]
const draft = (extra: Partial<IncidentDraft> = {}): IncidentDraft => ({ ...EMPTY_DRAFT, ...extra })
const person = (who: PersonDraft['who'], extra: Partial<PersonDraft> = {}): PersonDraft => ({ id: `p-${who}`, who, name: who === 'OUTSIDE' ? 'Autista Demo' : 'Ada Demo', involvement: 'INJURED', ...extra })

describe('someone hurt first', () => {
  it('a device that knows no number says to call the ambulance, big, with nothing to press; never the number of another country', () => {
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', FLOOR_NAMESPACES) }, createElement(EmergencyBanner, { model: { number: null, dials: true, firstAiders: null, help: { kind: 'send', label: 'Safety', failed: true } }, t: createTranslator('en', CATALOGUE.en['floor-incident']!), locale: 'en', onAction: () => undefined, headingId: 'h' })))
    expect(html).toContain('the ambulance')
    expect(html).toContain('Call the ambulance, and call out loud.')
    expect(html).not.toMatch(/tel:|112/)
  })

  it('the tiles are Incident (someone hurt) · Near miss · Hazard, in factory-domain’s words in both languages', () => {
    expect(KINDS).toEqual(['INJURY', 'NEAR_MISS', 'HAZARD'])
    for (const locale of LOCALES) {
      const words = CATALOGUE[locale]['floor-incident'] ?? {}
      for (const kind of KINDS) expect(words[`kind.${kind}`], `${locale} ${kind}`).toBe(KIND_WORDS[kind][locale])
    }
  })
})

describe('where: "Here: this station" first', () => {
  it('here, this station’s machines, the site’s areas, somewhere else last', () => {
    expect(whereTiles({ station: SEW, machines: MACHINES, areas: AREAS }).map(whereId)).toEqual(['here', 'machine:m1', 'area:a1', 'elsewhere'])
    // A tablet with no station (a line tablet, a phone): areas and somewhere else; never "here".
    expect(whereTiles({ station: null, machines: [], areas: AREAS }).map(whereId)).toEqual(['area:a1', 'elsewhere'])
    // Offline, never read: here and somewhere else still make a report.
    expect(whereTiles({ station: SEW, machines: [], areas: [] }).map(whereId)).toEqual(['here', 'elsewhere'])
  })

  it('the machine report’s machine comes right after "here", picked; one of this station’s is not listed twice', () => {
    const tiles = whereTiles({ station: SEW, machines: MACHINES, areas: AREAS, offered: { id: 'm9', assetNumber: 'SEW-09' } })
    expect(tiles.map(whereId)).toEqual(['here', 'machine:m9', 'machine:m1', 'area:a1', 'elsewhere'])
    expect(offeredWhere(tiles, 'm9')).toEqual({ kind: 'machine', id: 'm9', assetNumber: 'SEW-09', here: false })
    expect(whereTiles({ station: SEW, machines: MACHINES, areas: [], offered: MACHINES[0] }).map(whereId)).toEqual(['here', 'machine:m1', 'elsewhere'])
    expect(offeredWhere(tiles, null)).toBeNull()
  })
})

describe('sending: three taps, held with the reason', () => {
  it('Send waits for a kind and a place; somewhere else needs words; offline is no reason', () => {
    expect(sendHeld(draft())).toBe('held.kind')
    expect(sendHeld(draft({ kind: 'HAZARD' }))).toBe('held.where')
    expect(sendHeld(draft({ kind: 'HAZARD', where: { kind: 'elsewhere' } }))).toBe('held.place')
    expect(sendHeld(draft({ kind: 'HAZARD', where: { kind: 'elsewhere' }, place: 'Cortile' }))).toBeNull()
    expect(sendHeld(draft({ kind: 'HAZARD', where: { kind: 'here' } }))).toBeNull()
    expect(sendHeld(draft({ kind: 'HAZARD', where: { kind: 'here' } }), true)).toBe('held.busy')
  })

  it('the three-tap body: Hazard → Here → Send is the kind, "here" and the language; the API refuses none of it', () => {
    const body = reportBody(draft({ kind: 'HAZARD', where: { kind: 'here' } }), 'it')
    expect(body).toEqual({ kind: 'HAZARD', language: 'it', here: true })
    expect(reportRefusal({ kind: body.kind, anonymous: false, via: 'FLOOR', people: [], where: { stationId: 'the tablet’s' }, occurredAt: new Date(0), now: new Date() })).toBeNull()
  })

  it('where in the body: a machine here says here too; an area; somewhere else as words', () => {
    expect(reportBody(draft({ kind: 'NEAR_MISS', where: { kind: 'machine', id: 'm1', assetNumber: 'SEW-21', here: true } }), 'en')).toMatchObject({ machineId: 'm1', here: true })
    expect(reportBody(draft({ kind: 'NEAR_MISS', where: { kind: 'machine', id: 'm9', assetNumber: 'SEW-09', here: false } }), 'en')).not.toHaveProperty('here')
    expect(reportBody(draft({ kind: 'NEAR_MISS', where: { kind: 'area', id: 'a1', code: 'CUC', name: 'Cucitura' } }), 'en')).toMatchObject({ areaId: 'a1' })
    expect(reportBody(draft({ kind: 'NEAR_MISS', where: { kind: 'elsewhere' }, place: '  Cortile  ' }), 'en')).toMatchObject({ place: 'Cortile' })
    expect(reportBody(draft({ kind: 'NEAR_MISS', where: { kind: 'here' }, words: '  Cavo a terra  ' }), 'en')).toMatchObject({ what: 'Cavo a terra' })
    expect(reportBody(draft({ kind: 'NEAR_MISS', where: { kind: 'here' }, words: '   ' }), 'en')).not.toHaveProperty('what')
  })

  it('the people of an incident: me, a worker by id, someone from outside by name; none for a near miss or a hazard', () => {
    const people = [person('ME', { workerId: 'w-me' }), person('WORKER', { workerId: 'w-2', name: 'Paolo Demo', involvement: 'INVOLVED' }), person('OUTSIDE')]
    expect(reportBody(draft({ kind: 'INJURY', where: { kind: 'here' }, people }), 'it').people).toEqual([
      { who: 'ME', involvement: 'INJURED' },
      { who: 'WORKER', workerId: 'w-2', involvement: 'INVOLVED' },
      { who: 'OUTSIDE', outsideName: 'Autista Demo', involvement: 'INJURED' },
    ])
    // A colleague by hand, and one not named yet: never as somebody from outside.
    expect(reportBody(draft({ kind: 'INJURY', where: { kind: 'here' }, people: [person('COLLEAGUE', { name: ' Nina ' }), person('COLLEAGUE', { name: '' })] }), 'it').people).toEqual([
      { who: 'COLLEAGUE', outsideName: 'Nina', involvement: 'INJURED' },
      { who: 'COLLEAGUE', involvement: 'INJURED' },
    ])
    expect(peopleAsked('INJURY')).toBe(true)
    expect(peopleAsked('HAZARD')).toBe(false)
    expect(reportBody(draft({ kind: 'HAZARD', where: { kind: 'here' }, people }), 'it')).not.toHaveProperty('people')
    // Picking another kind drops the people (the design asks them for an incident only).
    expect(kindPicked(draft({ kind: 'INJURY', people }), 'NEAR_MISS').people).toEqual([])
  })
})

describe('without a name: a near miss or a hazard, naming nobody, never queued', () => {
  it('only the kinds the API allows; an injury drops the switch', () => {
    expect(mayGoWithoutName('NEAR_MISS')).toBe(true)
    expect(mayGoWithoutName('HAZARD')).toBe(true)
    expect(mayGoWithoutName('INJURY')).toBe(false)
    expect(mayGoWithoutName(null)).toBe(false)
    expect(mayGoWithoutName('HAZARD', ['NEAR_MISS'])).toBe(false)
    expect(kindPicked(draft({ kind: 'HAZARD', withoutName: true }), 'INJURY').withoutName).toBe(false)
    expect(sendsWithoutName(draft({ kind: 'INJURY', withoutName: true }))).toBe(false)
  })

  it('its body says anonymous and names nobody, so the API accepts it (factory-domain anonymousRefusal)', () => {
    const body = reportBody(draft({ kind: 'HAZARD', where: { kind: 'here' }, withoutName: true, people: [person('ME')] }), 'en', { anonymousKinds: ANONYMOUS_KINDS, occurredAt: '2026-11-03T08:00:00.000Z' })
    expect(body).toEqual({ kind: 'HAZARD', language: 'en', occurredAt: '2026-11-03T08:00:00.000Z', here: true, anonymous: true })
    expect(anonymousRefusal({ kind: body.kind, anonymous: true, via: 'FLOOR', queued: false, people: body.people ?? [] })).toBeNull()
  })

  it('a report with the name queues as safety.incident.report without its time (the envelope carries the tap’s)', () => {
    expect(QUEUED_KIND).toBe('safety.incident.report')
    expect(QUEUED_ACTIONS[QUEUED_KIND].permission).toBe('floor.work')
    const payload = queuedPayload(reportBody(draft({ kind: 'INJURY', where: { kind: 'here' } }), 'it', { occurredAt: '2026-11-03T08:00:00.000Z' }))
    expect(payload).toEqual({ kind: 'INJURY', language: 'it', here: true })
    expect(payload).not.toHaveProperty('anonymous')
    // The queue refuses a report without a name (its ledger names the tablet): the screen never queues one.
    expect(anonymousRefusal({ kind: 'HAZARD', anonymous: true, via: 'FLOOR', queued: true, people: [] })?.code).toBe('ANONYMOUS_NOT_QUEUED')
    expect(whatKeyOf(QUEUED_KIND)).toBe('incident')
  })
})

describe('people and photos', () => {
  it('me once, another worker from the tablet’s list (never me, never twice), someone from outside by name, twenty at most', () => {
    const facts = { meId: 'w-me' }
    expect(personHeld(draft(), 'ME', facts)).toBeNull()
    expect(personHeld(draft({ people: [person('ME', { workerId: 'w-me' })] }), 'ME', facts)).toBe('held.meAdded')
    // No list of names is no reason any more: a colleague is written by hand, or not named yet.
    expect(personHeld(draft(), 'WORKER', { meId: 'w-me' })).toBeNull()
    expect(personHeld(draft(), 'COLLEAGUE', { meId: 'w-me' })).toBeNull()
    expect(personHeld(draft({ people: Array.from({ length: INCIDENT_LIMITS.people }, (_, at) => person('OUTSIDE', { id: `o${at}` })) }), 'OUTSIDE', facts)).toBe('held.peopleFull')
    expect(workerHeld(draft(), 'w-me', 'w-me')).toBe('held.thatIsMe')
    expect(workerHeld(draft({ people: [person('WORKER', { workerId: 'w-2' })] }), 'w-2', 'w-me')).toBe('held.personAdded')
    expect(workerHeld(draft(), 'w-2', 'w-me')).toBeNull()
    expect(outsideHeld('  ')).toBe('held.outsideName')
    expect(outsideHeld('Autista Demo')).toBeNull()
  })

  it('a photo needs the network, four at most, within 30 minutes of the report', () => {
    const now = new Date('2026-11-03T09:00:00.000Z')
    expect(photoHeld({ online: false, count: 0 })).toBe('held.photoOffline')
    expect(photoHeld({ online: true, count: PHOTOS_MAX })).toBe('held.photosFull')
    expect(photoHeld({ online: true, count: 1, since: '2026-11-03T08:20:00.000Z', now })).toBe('held.photoWindow')
    expect(photoHeld({ online: true, count: 1, since: '2026-11-03T08:40:00.000Z', now })).toBeNull()
    expect(photoHeld({ online: true, count: 0, busy: true })).toBe('held.busy')
    expect(PHOTOS_MAX).toBe(INCIDENT_LIMITS.floorPhotos)
  })

  it('photos go up one at a time, in order, named by the report’s number (never a person)', () => {
    expect(nextUpload([{ id: '1', name: 'a', state: 'added' }, { id: '2', name: 'b', state: 'waiting' }, { id: '3', name: 'c', state: 'waiting' }])?.id).toBe('2')
    expect(nextUpload([{ id: '1', name: 'a', state: 'sending' }, { id: '2', name: 'b', state: 'waiting' }])).toBeNull()
    expect(photoName('INC-2026-0012', 2)).toBe('INC-2026-0012-photo-2.jpg')
    expect(photoName(null, 1)).toBe('incident-photo-1.jpg')
  })
})

describe('the call for help in one tap', () => {
  const type = (code: string, kind: string) => ({ id: `t-${code}`, kind, code, labelIt: code, labelEn: code, labelI18n: {}, icon: null, colour: null }) as HelpStation['tiles'][number]['type']
  const station_ = (types: HelpStation['tiles'][number]['type'][], open: HelpStation['tiles'][number]['open'] = null): HelpStation => ({
    station: { id: 's', code: 'SEW-02', name: 'Cucitura 2', line: null },
    tiles: types.map((entry, index) => ({ type: entry, open: index === 0 ? open : null })),
    open: [],
  })

  const phone: HelpStation = { station: null, tiles: [], open: [] }
  const queueOf = (enqueue: (kind: string, payload: Readonly<Record<string, unknown>>) => Promise<{ clientEventId: string }>) => ({ enqueue }) as unknown as Parameters<typeof pressHurt>[0]['queue']
  const NO_API = {} as Parameters<typeof pressHurt>[0]['api']

  it('the red button really sends from a phone: no station, no such kind at the site, nothing read; it goes by its code', async () => {
    const kept: { kind: string; payload: unknown }[] = []
    const queue = queueOf(async (kind, payload) => (kept.push({ kind, payload }), { clientEventId: 'e-1' }))
    for (const station of [phone, null, station_([type('MATERIAL', 'MATERIAL')])]) {
      expect(await pressHurt({ api: NO_API, queue, waiting: hurtWaiting([], 'w1', station) })).toEqual({ kind: 'kept', clientEventId: 'e-1' })
    }
    expect(kept).toEqual(Array.from({ length: 3 }, () => ({ kind: 'andon.call.send', payload: { code: 'SAFETY' } })))
  })

  it('a second tap shows the one that waits here, never a second one; another person’s is not theirs', async () => {
    const never = queueOf(async () => { throw new Error('sent twice') })
    const safety = type('SAFETY', 'OTHER')
    const waits = (typeId: string, workerId = 'w1') => [{ clientEventId: 'e1', typeId, at: '', workerId }]
    for (const typeId of ['SAFETY', safety.id]) expect(await pressHurt({ api: NO_API, queue: never, waiting: hurtWaiting(waits(typeId), 'w1', station_([safety])) })).toEqual({ kind: 'kept', clientEventId: 'e1' })
    expect(hurtWaiting(waits('SAFETY', 'w2'), 'w1', phone)).toBeNull()
    expect(hurtWaiting(waits('t-MATERIAL'), 'w1', phone)).toBeNull()
  })

  it('a device that can keep nothing sends it straight to the office; that fails too: it says so, and never "called"', async () => {
    const full = queueOf(async () => { throw new Error('no room') })
    const asked: unknown[] = []
    const api = (up: boolean) => ({ get: async () => ({}), request: async (...input: unknown[]) => { asked.push(input); if (!up) throw new Error('down'); return {} } }) as unknown as Parameters<typeof pressHurt>[0]['api']
    expect(await pressHurt({ api: api(true), queue: full, waiting: null })).toEqual({ kind: 'sent' })
    expect(asked[0]).toMatchObject(['POST', '/production/calls/station', { body: { code: 'SAFETY', clientEventId: expect.any(String) } }])
    expect(await pressHurt({ api: api(false), queue: full, waiting: null })).toEqual({ kind: 'failed' })
  })

  it('the open call is shown, and asks where they are only after it went out', () => {
    const open = (extra: object) => ({ id: 'c1', type: type('SAFETY', 'OTHER'), sentAt: new Date().toISOString(), caller: null, saidPlace: { name: null }, ...extra }) as unknown as HelpStation['open'][number]
    const now = new Date()
    expect(hurtCallOf({ open: [open({})] }, now)?.id).toBe('c1')
    // A call that names nobody holds the button for a moment only: the next press may be another person's. Its own sender still says the place.
    const old = open({ sentAt: new Date(now.getTime() - 10 * 60_000).toISOString() })
    expect(hurtCallOf({ open: [old] }, now)).toBeNull()
    expect(hurtCallOf({ open: [old] }, now, 'c1')?.id).toBe('c1')
    expect(hurtCallOf({ open: [open({ type: type('MATERIAL', 'MATERIAL') })] }, now)).toBeNull()
  })

  it('every floor has the tile of a person hurt first, also a site that lacks the kind and a device that read nothing', () => {
    expect(hurtFirst(phone).tiles.map((tile) => tile.type.code)).toEqual(['SAFETY'])
    expect(hurtFirst(station_([type('MATERIAL', 'MATERIAL'), type('SAFETY', 'OTHER')])).tiles.map((tile) => tile.type.id)).toEqual(['t-SAFETY', 't-MATERIAL'])
    expect(sendPayload(HURT_TILE.type)).toEqual({ code: 'SAFETY' })
  })
})

describe('the wiring', () => {
  it('the red button of this page is that press, whatever was read; never a door to another page', () => {
    const page = readFileSync(new URL('./Incident.tsx', import.meta.url), 'utf8')
    expect(page).toContain("case 'callHelp':\n        return void callHelp()")
    const press = page.slice(page.indexOf('const callHelp = async'), page.indexOf('/** Where the person is, told'))
    // "Call again" on the card of the open call rings that one; the red button without a card is judged by its place.
    expect(press).toContain("await pressHurt({ api, queue, waiting: hurtQueued, another, again: helpButton.kind === 'open' })")
    expect(press).not.toMatch(/router|station/)
    // The place told after it is the call's, never the report's own "somewhere else" (two acts, two names).
    expect(page).toContain("case 'hurtPlace':\n        return void sayPlace(action.departmentId)")
    const html = (help: HelpButton, dials = false) => renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['floor', 'floor-incident', 'floor-help', 'floor-help2', 'floor-calls', 'floor-tasks']) }, createElement(EmergencyBanner, { model: { number: '112', dials, firstAiders: [], help, departments: [{ id: 'd1', no: 1, code: 'CUT', name: 'Cutting', shortName: 'Cutting', icon: null, tone: 'blue', closed: false } as never], online: true }, t: createTranslator('en', CATALOGUE.en['floor-incident']!), locale: 'en', onAction: () => undefined, headingId: 'x' })))
    expect(html({ kind: 'send', label: 'Safety' })).toMatch(/<button[^>]*danger[^>]*>[\s\S]*Call for help: Safety/)
    expect(html({ kind: 'send', label: 'Safety', failed: true })).toContain('It did not go. Call 112')
    // On a phone the number is one press beside it; a tablet cannot call, so it only shows it.
    expect(html({ kind: 'send', label: 'Safety' }, true)).toContain('href="tel:112"')
    expect(html({ kind: 'send', label: 'Safety' })).not.toContain('tel:')
    // Where they are is asked once the call is out, never before; a refused one can be sent again.
    expect(html({ kind: 'send', label: 'Safety' })).not.toContain('Cutting')
    expect(html({ kind: 'open', label: 'Safety', status: 'SENT', place: 'ask' })).toContain('Cutting')
    expect(html({ kind: 'open', label: 'Safety', status: 'SENT', place: null })).not.toContain('Cutting')
    expect(html({ kind: 'queued', label: 'Safety', ticks: 'refused', refusal: null })).toMatch(/It did not go[\s\S]*Call for help: Safety/)
    // "Help is called" only when the office has it: until then nobody knows of the call.
    for (const ticks of ['saved', 'sending'] as const) {
      const waits = html({ kind: 'queued', label: 'Safety', ticks, refusal: null })
      expect(waits, ticks).toContain('NOT SENT YET')
      expect(waits, ticks).toContain('Call 112. Call out loud.')
      expect(waits, ticks).not.toMatch(/Help (is )?called/)
    }
    expect(html({ kind: 'queued', label: 'Safety', ticks: 'recorded', refusal: null })).toMatch(/Help is called: Safety\.(?![^]*NOT SENT YET)/)
  })

  it('who is not in the list of names is a colleague all the same: the list has a way to write one by hand; the names go with the sign-out', async () => {
    const { designScreen } = await import('./fixtures')
    const { STARTS, forgetIncidentStart } = await import('./starts')
    const pick = designScreen.cases.find((entry) => entry.id === 'details-pick-worker')!
    const html = renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', [...FLOOR_NAMESPACES]) }, createElement(designScreen.view as never, { model: pick.model })))
    expect(html).toContain('Not in this list')
    STARTS.keep('start', { colleagues: [{ id: 'w', name: 'Made-up' }] } as never)
    forgetIncidentStart()
    expect(STARTS.get('start')).toBeNull()
  })

  it('the tile’s page, its catalogue, the offline move, the machine report’s hook, the handoff taken once', () => {
    expect(TASK_ROUTES.incident).toBe('/floor/incident')
    expect(FLOOR_PAGES).toContain('/floor/incident')
    expect(FLOOR_NAMESPACES).toContain('floor-incident')
    expect(INCIDENT_PAGE).toBe(TASK_ROUTES.incident)
    offerIncident({ machine: { id: 'm1', assetNumber: 'SEW-21' }, kind: 'HAZARD' })
    expect(takeIncidentOffer()).toEqual({ machine: { id: 'm1', assetNumber: 'SEW-21' }, kind: 'HAZARD' })
    expect(takeIncidentOffer()).toBeNull()
  })

  it('every refusal this screen knows is one of the API’s, with its words in both languages', async () => {
    const { INCIDENT_REFUSALS } = await import('@nexus/factory-domain/safety/incidents/rules')
    for (const code of KNOWN_REFUSALS) {
      expect(INCIDENT_REFUSALS, code).toContain(code)
      expect(isKnownRefusal(code)).toBe(true)
      for (const locale of LOCALES) expect(CATALOGUE[locale]['floor-incident']?.[`refusal.${code}`], `${locale} ${code}`).toBeTruthy()
    }
    expect(isKnownRefusal('CLIENT_ID_REUSED')).toBe(false)
  })
})
