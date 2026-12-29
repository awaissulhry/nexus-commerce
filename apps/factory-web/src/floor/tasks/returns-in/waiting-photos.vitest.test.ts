import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import type { Locale } from '../../../lib/i18n/locales'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { AGAIN_MS, HANGS_MS, KEEPS_VERSION_MS, photoPauseMs, type PhotoWay } from '../shared/goes-later'
import { uploadPhoto } from './api'
import type { NotSent } from './model'
import { PhotosLine } from './view/PhotosLine'
import { leavesPhotos, photosKeepVersion, photosOf, returnsWaiting, WaitingPhotos, type PhotosHere, type SendPhoto } from './waiting-photos'

/** The photos of a return go by themselves, whatever page is open, in the time of who took them. Made-up data. */

const ANA = 'worker-ana'
const BEN = 'worker-ben'
const shot = (key: string, returnId = 'r1') => ({ key, returnId, target: { kind: 'line' as const, id: 'l1' }, blob: new Blob(['made-up']), name: `${key}.jpg` })
const settle = () => vi.advanceTimersByTimeAsync(0)
/** Answers of the office, by the photo's key; none: it has it. */
const book = (answers: Record<string, (NotSent | null | 'breaks')[]> = {}) => {
  const asked: string[] = []
  const send: SendPhoto = async ({ key }) => {
    asked.push(key)
    const answer = answers[key]?.shift() ?? null
    if (answer === 'breaks') throw new Error('the network went')
    return answer
  }
  const photos = new WaitingPhotos(send)
  return { photos, asked, keys: () => photos.getSnapshot().photos.map((photo) => [photo.key, photo.why]) }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the photos of a return', () => {
  it('go one after the other; one that did not go stays, in its order and with why, and goes again after a while; one that never can stays until it is removed', async () => {
    const { photos, asked, keys } = book({ b: ['other'], c: ['breaks', null] })
    photos.setContext(ANA, true)
    photos.add(ANA, [shot('a'), shot('b'), shot('c'), shot('d')])
    await settle()
    expect(asked).toEqual(['a', 'b', 'c', 'd'])
    expect(keys()).toEqual([
      ['b', 'other'],
      ['c', 'again'],
    ])
    expect(photosOf(photos.getSnapshot(), ANA)).toEqual({ waiting: 1, open: 0, other: 1 })
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(asked).toEqual(['a', 'b', 'c', 'd', 'c'])
    expect(keys()).toEqual([['b', 'other']])
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 3)
    expect(asked).toHaveLength(5)
    photos.drop(BEN, 'other')
    expect(keys()).toHaveLength(1)
    photos.drop(ANA, 'other')
    expect(keys()).toEqual([])
  })

  it('the office cannot confirm it for a long time: the bytes go once, not every time, and the pause grows; one that is there, or a press, and it begins anew', async () => {
    const asked: string[] = []
    let broken = true
    const api = {
      get: async () => ({}),
      request: async (_method: string, path: string) => {
        asked.push(path.endsWith('/complete') ? 'complete' : 'announce')
        if (broken && path.endsWith('/complete')) throw new Error('500')
        return { file: { id: 'file-1' }, upload: { method: 'PUT', url: '/local-files?token=made-up', headers: {}, expiresAt: '2030-01-01T00:00:00Z' } }
      },
    } as unknown as ApiClient
    vi.stubGlobal('fetch', async () => (asked.push('bytes'), new Response(null, { status: 200 })))
    const photos = new WaitingPhotos(async (photo, still) => ((await uploadPhoto(api, photo.returnId, photo.target, photo.blob, photo.name, photo.way, still)).ok ? null : 'again'))
    photos.setContext(ANA, true)
    photos.add(ANA, [shot('a')])
    await vi.waitFor(() => expect(asked).toHaveLength(3))
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(asked.filter((what) => what !== 'complete')).toEqual(['announce', 'bytes'])
    // 15 s, 30 s, 1 min, 2 min, 4 min: six tries in ten minutes, not forty.
    expect(asked.filter((what) => what === 'complete')).toHaveLength(6)
    expect([1, 2, 3, 9].map(photoPauseMs)).toEqual([15_000, 30_000, 60_000, 300_000])
    broken = false
    photos.again()
    await settle()
    expect(photos.getSnapshot().photos).toEqual([])
  })

  it('the store has lost what was sent on an earlier try: the bytes go again; the office that says no right after them means it', async () => {
    const asked: string[] = []
    const says: string[] = ['breaks', 'conflict', 'ok', 'conflict']
    const api = {
      get: async () => ({}),
      request: async (_method: string, path: string) => {
        const answer = path.endsWith('/complete') ? says.shift() : 'ok'
        asked.push(path.endsWith('/complete') ? 'complete' : 'announce')
        if (answer === 'breaks') throw new Error('500')
        if (answer === 'conflict') throw new ApiError('conflict', 409, 'conflict', 'made-up')
        return { file: { id: 'file-1' }, upload: { method: 'PUT', url: '/local-files?token=made-up', headers: {}, expiresAt: '2030-01-01T00:00:00Z' } }
      },
    } as unknown as ApiClient
    vi.stubGlobal('fetch', async () => (asked.push('bytes'), new Response(null, { status: 200 })))
    const bring = (way: PhotoWay) => uploadPhoto(api, 'r1', { kind: 'line', id: 'l1' }, new Blob(['made-up']), 'a.jpg', way, () => true)
    const way: PhotoWay = { key: 'a' }
    const kinds = [await bring(way), await bring(way), await bring(way), await bring({ key: 'b' })].map((answer) => (answer.ok ? 'there' : answer.problem.kind))
    expect(kinds).toEqual(['unavailable', 'unavailable', 'there', 'conflict'])
    expect(asked).toEqual(['announce', 'bytes', 'complete', 'complete', 'bytes', 'complete', 'announce', 'bytes', 'complete'])
  })

  it('without a network they wait, and nobody is told in the first seconds; it is back: at once', async () => {
    const { photos, asked } = book()
    photos.setContext(ANA, false)
    photos.add(ANA, [shot('a')])
    await vi.advanceTimersByTimeAsync(HANGS_MS - 1)
    expect(photosOf(photos.getSnapshot(), ANA).waiting).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(photosOf(photos.getSnapshot(), ANA).waiting).toBe(1)
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 3)
    expect(asked).toEqual([])
    photos.setContext(ANA, true)
    await settle()
    expect([asked, photos.getSnapshot()]).toEqual([['a'], { photos: [], busy: false }])
  })

  it('never in the time of the next person, who reads nothing of them; its own person is back: they go', async () => {
    const { photos, asked } = book()
    photos.setContext(ANA, false)
    photos.add(ANA, [shot('a')])
    photos.setContext(null, true)
    photos.setContext(BEN, true)
    photos.add(BEN, [shot('b', 'r2')])
    await vi.advanceTimersByTimeAsync(AGAIN_MS * 2)
    expect(asked).toEqual(['b'])
    const now = photos.getSnapshot()
    expect([photosOf(now, BEN), leavesPhotos(now, BEN), leavesPhotos(now, ANA)]).toEqual([{ waiting: 0, open: 0, other: 0 }, false, true])
    photos.setContext(ANA, true)
    await settle()
    expect(asked).toEqual(['b', 'a'])
  })

  it('one that comes while others are on their way goes in the same round; the person\'s own press waits for no pause', async () => {
    const answers: ((value: null) => void)[] = []
    const asked: string[] = []
    const photos = new WaitingPhotos((photo) => (asked.push(photo.key), new Promise((resolve) => answers.push(resolve))))
    photos.setContext(ANA, true)
    photos.add(ANA, [shot('a')])
    photos.add(ANA, [shot('b')])
    photos.again()
    expect(asked).toEqual(['a'])
    answers[0]!(null)
    await settle()
    expect(asked).toEqual(['a', 'b'])
    const second = book({ a: ['again'] })
    second.photos.setContext(ANA, true)
    second.photos.add(ANA, [shot('a')])
    await settle()
    second.photos.again()
    await settle()
    expect(second.asked).toEqual(['a', 'a'])
  })

  it('the next person has photos of their own, and one of the person before is still on its way: theirs go right after it, in their own time', async () => {
    const answers: ((value: null) => void)[] = []
    const asked: string[] = []
    const photos = new WaitingPhotos((photo, still) => (asked.push(`${photo.key} ${still()}`), new Promise((resolve) => answers.push(resolve))))
    photos.setContext(BEN, false)
    photos.add(BEN, [shot('b')])
    photos.setContext(ANA, true)
    photos.add(ANA, [shot('a')])
    photos.setContext(BEN, true)
    expect(asked).toEqual(['a true'])
    answers[0]!(null)
    await settle()
    expect(asked).toEqual(['a true', 'b true'])
  })

  it('the person changes on the way: the next step is not taken in the time of the next one', async () => {
    const asked: string[] = []
    const api = {
      get: async () => ({}),
      request: async (_method: string, path: string) => (asked.push(path.endsWith('/complete') ? 'complete' : 'announce'), { file: { id: 'file-1' }, upload: { method: 'PUT', url: '/local-files?token=made-up', headers: {}, expiresAt: '2030-01-01T00:00:00Z' } }),
    } as unknown as ApiClient
    const photos = new WaitingPhotos(async (photo, still) => ((await uploadPhoto(api, photo.returnId, photo.target, photo.blob, photo.name, photo.way, still)).ok ? null : 'again'))
    // The bytes are on their way when Ben signs in.
    vi.stubGlobal('fetch', async () => (photos.setContext(BEN, true), new Response(null, { status: 200 })))
    photos.setContext(ANA, true)
    photos.add(ANA, [shot('a')])
    await vi.waitFor(() => expect(photosOf(photos.getSnapshot(), ANA).waiting).toBe(1))
    expect(asked).toEqual(['announce'])
  })

  it('a page that is loaded anew would lose them, whoever they are of; a new version waits a day, never for ever', () => {
    const { photos } = book()
    photos.setContext(ANA, false)
    photos.add(ANA, [shot('a'), shot('b'), shot('c', 'r2')])
    photos.setContext(BEN, false)
    const now = photos.getSnapshot()
    expect([returnsWaiting(now), photosKeepVersion(now), photosKeepVersion(now, Date.now() + KEEPS_VERSION_MS)]).toEqual([2, 3, 0])
  })
})

describe('the app has them, not the page', () => {
  it('the app wires them; the page adds and shows, and asks nothing when it is left', () => {
    const app = readFileSync(new URL('../../FloorApp.tsx', import.meta.url), 'utf8')
    for (const wired of ['returnPhotos.setContext(pressesOf, online)', "leavesPhotos(returnPhotosNow, personHere) ? ('returnPhoto' as const)", 'lostByLoading(unsentNow).length + returnsWaiting(returnPhotosNow) > 0', '+ photosKeepVersion(returnPhotosNow)', "isHere(TASK_ROUTES.returnsin, pathname) ? photosOf(returnPhotosNow"])
      expect(app, wired).toContain(wired)
    const page = readFileSync(new URL('./ReturnsIn.tsx', import.meta.url), 'utf8')
    expect(page).not.toMatch(/leavePage|uploadPhoto|useState<readonly KeptPhoto/)
    // The last one that waited was refused: that is no sound of success.
    expect(page).toContain("feedback(never > before.never ? 'warning' : 'success')")
  })

  it('every other page says it, in the language of the floor', () => {
    const draw = (photos: PhotosHere, locale: Locale = 'en') =>
      renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor-returns-in']) } as never, createElement(PhotosLine, { photos, onOpen: () => undefined }))).replace(/<[^>]+>/g, ' ')
    expect(draw({ waiting: 1, open: 0, other: 0 }, 'it')).toMatch(/Una foto di un reso non è ancora partita.*Parte da sola/)
    expect(draw({ waiting: 1, open: 0, other: 0 })).toMatch(/A photo of a return is not sent yet.*It goes by itself.*Do not close the app before\..*Open/)
    expect(draw({ waiting: 2, open: 0, other: 1 }, 'it')).toMatch(/2 foto di resi non sono ancora partite/)
    expect(draw({ waiting: 0, open: 1, other: 1 })).toMatch(/does not take 2 photos of returns.*it says why/)
    expect(draw({ waiting: 0, open: 0, other: 0 })).toBe('')
  })
})
