import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { FloorWordsProvider } from '../../../lib/floor-words/provider'
import type { FloorLocale } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { sendWithoutName, uploadPhoto, type ReportAnswer } from './api'
import { EMPTY_DRAFT, type IncidentDraft, type ReportBody } from './model'
import { AGAIN_MS, HANGS_MS, KEEPS_VERSION_MS, type PhotoWay } from '../shared/goes-later'
import { ARRIVED_MS, keepsVersion, leftBehind, lostByLoading, QUIET_MS, unsentLine, UnsentReports, type UnsentDeps } from './unsent'
import { UnsentLines, type UnsentShown } from './view/UnsentLines'

/** A report that somebody sent is never gone with its page, and never told to the office in the time of somebody else. Made-up data. */

const ANA = 'worker-ana'
const BEN = 'worker-ben'
const body = { kind: 'HAZARD', here: true, anonymous: true } as unknown as ReportBody
const photo = (id: string) => ({ id, blob: new Blob(['made-up']), name: `${id}.jpg` })
const draft = (photos: IncidentDraft['photos'] = []): IncidentDraft => ({ ...EMPTY_DRAFT, kind: 'HAZARD', where: { kind: 'here' }, words: 'A made-up loose cable', withoutName: true, photos })
const recorded = (number = 'INC-1') => ({ ok: true as const, value: { incident: { id: `id-${number}`, number, kind: 'HAZARD', status: 'OPEN', anonymous: true, version: 1 }, replayed: false } as ReportAnswer })
const silent = (kind: 'offline' | 'unavailable' = 'unavailable') => ({ ok: false as const, problem: { kind } })
const no = (code: string) => ({ ok: false as const, problem: { kind: 'refused' as const, code, message: `No: ${code}`, fix: null } })

const book = (how: Partial<{ [K in keyof UnsentDeps]: ReturnType<typeof vi.fn> }> = {}, chance?: () => number) => {
  const deps = {
    send: vi.fn(async () => recorded()),
    read: vi.fn(async () => ({ ok: true, value: { id: 'id-INC-1', number: 'INC-1', kind: 'HAZARD', seenAt: null, closed: false } })),
    photo: vi.fn(async () => ({ ok: true, value: {} })),
    signedOut: vi.fn(),
    ...how,
  }
  return { deps, reports: new UnsentReports(deps as unknown as UnsentDeps, chance) }
}
const sent = (send: { readonly mock: { readonly calls: unknown[][] } }) => send.mock.calls.map((call) => call.slice(0, 2))
const settle = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('a report without a name', () => {
  it('its page is left before the network is back: it goes by itself, once, and its photo after it; every page says so until then', async () => {
    const { deps, reports } = book()
    reports.setContext(ANA, false)
    reports.add({ id: 'key-1', person: ANA, draft: draft([photo('p1')]), body }, true)
    expect(unsentLine(reports.getSnapshot(), ANA)).toBeNull() // its own page says it
    reports.show(null)
    expect(unsentLine(reports.getSnapshot(), ANA)).toEqual({ what: 'report', count: 1, id: 'key-1' })
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 4)
    expect(deps.send).not.toHaveBeenCalled()
    reports.setContext(ANA, true)
    await settle()
    expect(sent(deps.send)).toEqual([[body, 'key-1']])
    expect(deps.photo.mock.calls.map((call: unknown[]) => [call[0], call[2]])).toEqual([['id-INC-1', 'INC-1-photo-1.jpg']])
    expect(reports.getSnapshot()).toMatchObject({ reports: [], arrived: { person: ANA, number: 'INC-1' } })
    await vi.advanceTimersByTimeAsync(ARRIVED_MS)
    expect(reports.getSnapshot().arrived).toBeNull()
  })

  it('never in the time of the next person, nor while nobody is signed in: it waits for its own', async () => {
    const { deps, reports } = book()
    reports.setContext(ANA, false)
    reports.add({ id: 'key-1', person: ANA, draft: draft(), body }, true)
    reports.show(null)
    reports.setContext(null, true)
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 2)
    reports.setContext(BEN, true)
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 2)
    expect(deps.send).not.toHaveBeenCalled()
    // And the next person reads nothing of it, nor opens it.
    expect([unsentLine(reports.getSnapshot(), BEN), leftBehind(reports.getSnapshot(), BEN)]).toEqual([null, null])
    reports.ask('key-1')
    expect(reports.takeAsked()).toBeNull()
    reports.setContext(ANA, true)
    await vi.advanceTimersByTimeAsync(QUIET_MS.most)
    expect(deps.send).toHaveBeenCalledTimes(1)
  })

  it('its person signs in again: it does not go in the first second, which would point at them, but after a while that nobody can reckon; "Try again" is their own choice', async () => {
    const waits: number[] = []
    for (const chance of [0, 0.5, 1]) {
      const { deps, reports } = book({}, () => chance)
      reports.setContext(ANA, false)
      reports.add({ id: 'key-1', person: ANA, draft: draft(), body }, true)
      reports.show(null)
      reports.setContext(null, true)
      reports.setContext(ANA, false)
      // The network comes and goes meanwhile: that ends no wait.
      reports.setContext(ANA, true)
      const from = Date.now()
      while (deps.send.mock.calls.length === 0 && Date.now() - from < 200_000) await vi.advanceTimersByTimeAsync(1_000)
      waits.push(Date.now() - from)
    }
    expect(waits).toEqual([QUIET_MS.least, (QUIET_MS.least + QUIET_MS.most) / 2, QUIET_MS.most])
    const { deps, reports } = book()
    reports.setContext(ANA, false)
    reports.add({ id: 'key-1', person: ANA, draft: draft(), body }, true)
    reports.setContext(null, true)
    reports.setContext(ANA, true)
    reports.again('key-1')
    expect(deps.send).toHaveBeenCalledTimes(1)
  })

  it('no answer: again and again under the same key; one that hangs is said to wait after some seconds, not at once', async () => {
    let answer: (value: unknown) => void = () => undefined
    const send = vi.fn(() => new Promise((resolve) => (answer = resolve)))
    const { reports } = book({ send })
    reports.setContext(ANA, true)
    reports.add({ id: 'key-1', person: ANA, draft: draft(), body }, true)
    reports.show(null)
    await vi.advanceTimersByTimeAsync(HANGS_MS - 1)
    expect(unsentLine(reports.getSnapshot(), ANA)).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(unsentLine(reports.getSnapshot(), ANA)?.what).toBe('report')
    answer(silent())
    await settle()
    expect(send).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(sent(send)).toEqual([
      [body, 'key-1'],
      [body, 'key-1'],
    ])
    // Two at once never go.
    reports.again('key-1')
    expect(send).toHaveBeenCalledTimes(2)
    answer(recorded())
    await settle()
    expect(reports.getSnapshot().reports).toEqual([])
  })

  it('the office says no while nobody looks: every page says it, and what was written is there again; never sent by itself a second time', async () => {
    const { deps, reports } = book({ send: vi.fn(async () => no('WHERE_MISSING')) })
    reports.setContext(ANA, true)
    reports.add({ id: 'key-1', person: ANA, draft: draft([photo('p1')]), body }, true)
    reports.show(null)
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 3)
    expect(deps.send).toHaveBeenCalledTimes(1)
    expect(unsentLine(reports.getSnapshot(), ANA)?.what).toBe('refused')
    reports.ask('key-1')
    expect(reports.takeAsked()).toBe('key-1')
    expect(reports.of('key-1')?.problem).toMatchObject({ code: 'WHERE_MISSING' })
    expect(reports.take('key-1')).toMatchObject({ words: 'A made-up loose cable', photos: [{ id: 'p1' }] })
    expect(reports.getSnapshot().reports).toEqual([])
  })

  it('"Do not send" while its request is on the way: nothing is said of it any more, and no photo follows', async () => {
    let answer: (value: unknown) => void = () => undefined
    const { deps, reports } = book({ send: vi.fn(() => new Promise((resolve) => (answer = resolve))) })
    reports.setContext(ANA, true)
    reports.add({ id: 'key-1', person: ANA, draft: draft([photo('p1')]), body }, true)
    reports.take('key-1')
    answer(recorded())
    await settle()
    expect(reports.getSnapshot()).toMatchObject({ reports: [], arrived: null })
    expect(deps.photo).not.toHaveBeenCalled()
  })

  it('the session ended under it: it is said to the app once, and the report waits', async () => {
    const { deps, reports } = book({ send: vi.fn(async () => ({ ok: false, problem: { kind: 'signedOut' } })) })
    deps.signedOut.mockImplementation(() => reports.setContext(null, true))
    reports.setContext(ANA, true)
    reports.add({ id: 'key-1', person: ANA, draft: draft(), body }, true)
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 3)
    expect([deps.signedOut.mock.calls.length, deps.send.mock.calls.length, lostByLoading(reports.getSnapshot()).length]).toEqual([1, 1, 1])
  })

  it('a late "signed out" of the one before signs nobody else out, nor the same person who is back', async () => {
    for (const next of [BEN, ANA]) {
      const answers: ((value: unknown) => void)[] = []
      const { deps, reports } = book({ send: vi.fn(() => new Promise((resolve) => answers.push(resolve))) })
      reports.setContext(ANA, true)
      reports.add({ id: 'key-1', person: ANA, draft: draft(), body }, true)
      reports.setContext(null, true)
      reports.setContext(next, true)
      answers[0]!({ ok: false, problem: { kind: 'signedOut' } })
      await settle()
      expect([deps.signedOut.mock.calls.length, lostByLoading(reports.getSnapshot()).length], next).toEqual([0, 1])
    }
  })

  it('the person changes while the small read before the report hangs: the report itself does not go in the time of the next one', async () => {
    const asked: string[] = []
    let read: () => void = () => undefined
    const api = {
      get: () => new Promise<void>((resolve) => (read = resolve)),
      request: async (_method: string, path: string) => (asked.push(path), recorded().value),
    } as unknown as ApiClient
    const { reports } = book({ send: vi.fn((...call: Parameters<UnsentDeps['send']>) => sendWithoutName(api, ...call)) })
    reports.setContext(ANA, true)
    reports.add({ id: 'key-1', person: ANA, draft: draft(), body }, true)
    reports.setContext(BEN, true)
    read()
    await settle()
    expect(asked).toEqual([])
    // The same person is back: also then not in that first second.
    reports.setContext(ANA, true)
    await vi.advanceTimersByTimeAsync(QUIET_MS.most)
    read()
    await settle()
    expect(asked).toEqual(['/safety/floor/incidents'])
  })
})

describe('the photos', () => {
  const queue = (result: { type: string; id: string } | null) => ({ online: true, sending: false, items: [{ clientEventId: 'event-1', state: result ? 'recorded' : 'waiting', refusal: null, result }] }) as never

  it('of a report with a name: once the queue brought it to the office, they follow by its number, whatever page is open', async () => {
    const { deps, reports } = book()
    reports.setContext(ANA, true)
    reports.add({ id: 'event-1', person: ANA, draft: draft([photo('p1'), photo('p2')]), body: null }, true)
    reports.show(null)
    reports.queueSays(queue(null))
    await settle()
    expect([unsentLine(reports.getSnapshot(), ANA)?.what, deps.send.mock.calls.length, deps.photo.mock.calls.length]).toEqual(['photo', 0, 0])
    reports.queueSays(queue({ type: 'Incident', id: 'id-INC-1' }))
    await settle()
    expect(deps.photo.mock.calls.map((call: unknown[]) => call[2])).toEqual(['INC-1-photo-1.jpg', 'INC-1-photo-2.jpg'])
    expect(reports.getSnapshot().reports).toEqual([])
  })

  it('without a photo it is only shown: with its page it leaves the book', async () => {
    const { reports } = book()
    reports.setContext(ANA, true)
    reports.add({ id: 'event-1', person: ANA, draft: draft(), body: null }, true)
    expect(reports.getSnapshot().reports).toHaveLength(1)
    reports.show(null)
    expect(reports.getSnapshot().reports).toEqual([])
  })

  it('one that did not go goes again after a while, behind the others; one the office refuses is said once, until somebody looked', async () => {
    const answers = [silent(), { ok: true, value: {} }, no('PHOTO_WINDOW')]
    const { deps, reports } = book({ photo: vi.fn(async () => answers.shift()) })
    reports.setContext(ANA, true)
    reports.add({ id: 'key-1', person: ANA, draft: draft([photo('p1'), photo('p2')]), body }, true)
    reports.show(null)
    await settle()
    expect(deps.photo).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(deps.photo.mock.calls.map((call: unknown[]) => call[2])).toEqual(['INC-1-photo-1.jpg', 'INC-1-photo-2.jpg', 'INC-1-photo-1.jpg'])
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 2)
    expect(deps.photo).toHaveBeenCalledTimes(3)
    expect(unsentLine(reports.getSnapshot(), ANA)?.what).toBe('photoRefused')
    expect(leftBehind(reports.getSnapshot(), ANA)).toBeNull()
    reports.show('key-1')
    expect(reports.of('key-1')?.uploads.map((one) => [one.state, one.refusal ?? null])).toEqual([
      ['failed', 'PHOTO_WINDOW'],
      ['added', null],
    ])
    reports.show(null)
    expect(reports.getSnapshot().reports).toEqual([])
  })

  it('those of a report without a name wait too after a new sign-in: the office sees when each came', async () => {
    const { deps, reports } = book({ photo: vi.fn(async () => silent()) }, () => 0)
    reports.setContext(ANA, true)
    reports.add({ id: 'key-1', person: ANA, draft: draft([photo('p1')]), body }, true)
    await settle()
    expect(deps.photo).toHaveBeenCalledTimes(1)
    reports.setContext(null, true)
    reports.setContext(ANA, true)
    await vi.advanceTimersByTimeAsync(QUIET_MS.least - 1)
    expect(deps.photo).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(deps.photo).toHaveBeenCalledTimes(2)
  })

  it('a photo that fails again and again waits longer each time; the report itself is small and is tried every time', async () => {
    const photos = book({ photo: vi.fn(async () => silent()) })
    photos.reports.setContext(ANA, true)
    photos.reports.add({ id: 'key-1', person: ANA, draft: draft([photo('p1')]), body }, true)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(photos.deps.photo).toHaveBeenCalledTimes(6)
    photos.reports.again('key-1', 'p1')
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(photos.deps.photo).toHaveBeenCalledTimes(8)
    const itself = book({ send: vi.fn(async () => silent()) })
    itself.reports.setContext(ANA, true)
    itself.reports.add({ id: 'key-1', person: ANA, draft: draft(), body }, true)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(itself.deps.send).toHaveBeenCalledTimes(41)
  })

  it('the office knows the report no more: it is asked once, and the photo is said to be refused', async () => {
    const { deps, reports } = book({ read: vi.fn(async () => ({ ok: false, problem: { kind: 'notFound' } })) })
    reports.setContext(ANA, true)
    reports.add({ id: 'event-1', person: ANA, draft: draft([photo('p1')]), body: null }, true)
    reports.show(null)
    reports.queueSays(queue({ type: 'Incident', id: 'id-INC-1' }))
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 5)
    expect([deps.read.mock.calls.length, deps.photo.mock.calls.length, unsentLine(reports.getSnapshot(), ANA)?.what]).toEqual([1, 0, 'photoRefused'])
  })

  /** The office and its store: each request answers the next thing said. */
  const office = (script: { readonly announce?: string[]; readonly put?: (number | 'dies')[]; readonly complete?: string[] }) => {
    const asked: string[] = []
    const api = {
      get: async () => ({}),
      request: async (_method: string, path: string, options: { idempotencyKey: string }) => {
        const complete = path.endsWith('/complete')
        asked.push(complete ? 'complete' : `announce ${options.idempotencyKey}`)
        if ((complete ? script.complete : script.announce)?.shift() === 'dies') throw new TypeError('network')
        return complete ? { file: { id: 'file-1' } } : { file: { id: 'file-1' }, upload: { method: 'PUT', url: '/local-files?token=made-up', headers: {}, expiresAt: '2030-01-01T00:00:00Z' } }
      },
    } as unknown as ApiClient
    vi.stubGlobal('fetch', async () => {
      const status = script.put?.shift() ?? 200
      asked.push(`put ${status}`)
      if (status === 'dies') throw new TypeError('network')
      return new Response(null, { status })
    })
    return { api, asked }
  }
  afterEach(() => vi.unstubAllGlobals())

  it('tried again, a photo goes on from where it stopped: announced twice it would count twice, and four are the most', async () => {
    const { api, asked } = office({ put: ['dies', 200], complete: ['dies', 'ok'] })
    const way: PhotoWay = { key: 'p1' }
    const go = () => uploadPhoto(api, 'id-1', new Blob(['made-up']), 'INC-1-photo-1.jpg', way, () => true)
    expect([(await go()).ok, (await go()).ok, (await go()).ok]).toEqual([false, false, true])
    expect(asked).toEqual(['announce p1', 'put dies', 'put 200', 'complete', 'complete'])
  })

  it('an address that is too old is asked for again, under the same key; the end of its person’s session stops it before the next step', async () => {
    const old = office({ put: [403, 200] })
    const way: PhotoWay = { key: 'p1' }
    await uploadPhoto(old.api, 'id-1', new Blob(['made-up']), 'a.jpg', way, () => true)
    expect((await uploadPhoto(old.api, 'id-1', new Blob(['made-up']), 'a.jpg', way, () => true)).ok).toBe(true)
    expect(old.asked).toEqual(['announce p1', 'put 403', 'announce p1', 'put 200', 'complete'])
    const gone = office({})
    expect((await uploadPhoto(gone.api, 'id-1', new Blob(['made-up']), 'a.jpg', { key: 'p2' }, () => gone.asked.length === 0)).ok).toBe(false)
    expect(gone.asked).toEqual(['announce p2'])
    // Gone before the first step: nothing goes at all.
    expect((await uploadPhoto(gone.api, 'id-1', new Blob(['made-up']), 'a.jpg', { key: 'p3' }, () => false)).ok).toBe(false)
    expect(gone.asked).toHaveLength(1)
  })
})

describe('what would lose them', () => {
  it('a page that is loaded anew: whoever they are of; a new version of the app waits a day, never for ever', () => {
    const { reports } = book()
    reports.setContext(ANA, false)
    reports.add({ id: 'key-1', person: ANA, draft: draft(), body }, true)
    reports.show(null)
    reports.setContext(BEN, false)
    const now = reports.getSnapshot()
    expect([lostByLoading(now).length, keepsVersion(now), keepsVersion(now, Date.now() + KEEPS_VERSION_MS)]).toEqual([1, 1, 0])
  })

  it('the app wires it: the person and the network, the queue, the browser’s question, the sign-out, the warning, the new version; no page and no Back key asks', () => {
    const app = readFileSync(new URL('../../FloorApp.tsx', import.meta.url), 'utf8')
    for (const wired of [
      'unsent.setContext(pressesOf, online)',
      'unsent.queueSays(queueSnapshot)',
      "window.addEventListener('beforeunload', ask)",
      'leavePage.holds(leaves)',
      'const held = queued + keepsVersion(unsentNow)',
      'mayTakeByHand({ ...versionNow, queued: held })',
      'secondsLeft: idle.secondsLeft, leaves }',
      'line: unsentLine(unsentNow, personHere)',
    ])
      expect(app, wired).toContain(wired)
    // What the device tells the office, and its own page to whoever is signed in, counts none of them: a number that falls in that second names the device.
    const counted = [/const queued = ([^\n]*)/, /queuedNow = useRef\(([^\n]*)\)/, /queuedNow\.current = ([^\n]*)/, /queuedActions: ([^,]*),/, /const queueEmpty = ([^\n]*)/].map((where) => where.exec(app)?.[1])
    expect(counted.slice(1)).toEqual(['queued', 'queued', 'queuedNow.current', 'queued === 0'])
    expect(counted[0]).toMatch(/^queuedCount\(/)
    expect(counted[0]).not.toMatch(/unsent|keepsVersion|lostBy/i)
    expect(app).toContain('step: saidStep }')
    expect(app).toContain('const saidStep = updateStep({ ...versionNow, queued })')
    // On a shared tablet the page of the PIN says nothing: the next one would read that somebody reported.
    expect(app).toContain("(device?.device.mode === 'PHONE' ? lostByLoading(unsentNow).length : 0)")
    const page = readFileSync(new URL('./Incident.tsx', import.meta.url), 'utf8')
    expect(page).not.toMatch(/leavePage|sendWithoutName|uploadPhoto|beforeunload/)
  })
})

describe('the line on every page', () => {
  const draw = (shown: UnsentShown, locale: FloorLocale = 'en') =>
    renderToString(
      createElement(I18nProvider, { locale: locale === 'ur' ? 'en' : locale, messages: messagesFor(locale, ['floor-incident']) }, createElement(FloorWordsProvider, { locale, children: createElement(UnsentLines, { shown, onOpen: () => undefined }) })),
    ).replace(/<[^>]+>/g, ' ')

  it('says what waits, in the language of the floor, and opens it; while a new one is written it opens nothing; else nothing stands there', () => {
    const line = { what: 'report', count: 1, id: 'key-1' } as const
    expect(draw({ line, arrived: null, opens: true })).toMatch(/Your report is not sent yet.*as long as you stay signed in\. Do not close the app before\..*Open/)
    expect(draw({ line: { ...line, count: 2 }, arrived: null, opens: false })).toMatch(/2 reports of yours are not sent yet(?!.*Open)/)
    expect(draw({ line: { ...line, what: 'refused' }, arrived: null, opens: true }, 'it')).toMatch(/non ha preso la tua segnalazione.*Aprila/)
    expect(draw({ line: { ...line, what: 'photo' }, arrived: null, opens: true }, 'ur')).toContain('تصاویر')
    expect(draw({ line: null, arrived: 'INC-1', opens: true })).toContain('Your report is sent: INC-1')
    expect(draw({ line: null, arrived: null, opens: true })).toBe('')
  })
})
