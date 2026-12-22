import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ApiError } from '../../lib/api/errors'
import type { ApiClient } from '../../lib/api/client'
import { sendWaiting } from './FloorChatHost'
import { memoryMedia, type MediaKeeper } from './media-kept'
import { waitingMediaOf, waitingMessageOf, type WaitingText } from './model'
import { bookKey, EMPTY_BOOK, readBook, withFileUp, writeBook } from './seen'
import { floorChat } from './store'

/** A photo and a voice message taken with no network: they wait on the phone, go once, in their turn. Every name is made up. */
const KEY = 'everybody'
const photo: WaitingText = { clientEventId: 'demo-photo-0001', key: KEY, text: '', mention: null, floorKind: null, replyTo: null, at: '2026-12-22T09:00:00.000Z', media: { kind: 'PHOTO', name: 'FLOOR-photo.jpg', seconds: null } }
const words: WaitingText = { clientEventId: 'demo-words-0002', key: KEY, text: 'Here is the seam', mention: null, at: '2026-12-22T09:01:00.000Z' }

let calls: string[]
let fail: string | null
let keeper: MediaKeeper
/** Answers the three calls of an upload and the post; `fail` names the one that finds no network. */
const api = (): ApiClient => {
  const request = async (_method: string, path: string, options: { body?: Record<string, unknown>; schema?: { parse: (value: unknown) => unknown } } = {}) => {
    const name = path.endsWith('/complete') ? 'complete' : path.endsWith('/files') ? 'announce' : 'post'
    calls.push(name === 'post' ? `post ${options.body?.clientEventId} ${JSON.stringify(options.body?.fileIds ?? null)}` : name)
    if (fail === name) throw new ApiError('unavailable', 0, 'network', 'offline')
    const answer = name === 'post' ? { key: KEY, messageId: `m-${calls.length}`, at: '2026-12-22T10:00:00.000Z', ask: null } : { file: { id: 'file-1', status: 'AVAILABLE' }, upload: { method: 'PUT', url: 'https://store.example.com/put', headers: {}, expiresAt: '2099-01-01T00:00:00.000Z' } }
    return options.schema ? options.schema.parse(answer) : answer
  }
  return { request, get: async () => undefined, post: (path: string, options: object) => request('POST', path, options) } as unknown as ApiClient
}
const realFetch = globalThis.fetch

beforeEach(async () => {
  calls = []
  fail = null
  keeper = memoryMedia()
  await keeper.put(photo.clientEventId, new Blob(['made-up'], { type: 'image/jpeg' }))
  globalThis.fetch = (async () => new Response(null, { status: 200 })) as typeof fetch
  floorChat.reset({ person: null, book: { ...EMPTY_BOOK, waiting: [photo, words] } })
})
afterEach(() => {
  globalThis.fetch = realFetch
  floorChat.reset()
})

describe('what was photographed or said with no network', () => {
  it('waits under the name it goes with: its basket, what it is and when', () => {
    const at = new Date('2026-12-22T09:05:07.000Z')
    const taken = { clientEventId: 'e1', title: 'B-0431', seconds: null, replyTo: null, at }
    expect(waitingMediaOf({ ...taken, key: '0190f0e2-6060-7000-8000-000000000001', kind: 'PHOTO', type: 'image/jpeg' }).media?.name).toMatch(/^B-0431-photo-20261222090507\.jpg$/)
    expect(waitingMediaOf({ ...taken, key: 'everybody', kind: 'AUDIO', type: 'audio/webm;codecs=opus', seconds: 7 })).toMatchObject({ at: at.toISOString(), text: '', media: { kind: 'AUDIO', name: 'FLOOR-voice-20261222090507.webm', seconds: 7 } })
  })
  it('goes in its turn: the photo up, its message under its own id, then the words; nothing of it stays on the phone', async () => {
    await sendWaiting(api(), keeper)
    const posts = calls.filter((call) => call.startsWith('post'))
    expect(posts).toEqual([`post ${photo.clientEventId} ["file-1"]`, `post ${words.clientEventId} null`])
    expect(floorChat.getSnapshot().book.waiting).toEqual([])
    expect(floorChat.getSnapshot().book.mine).toHaveLength(2)
    expect(await keeper.get(photo.clientEventId)).toBeNull()
  })

  it('the network gone between the upload and the message: it waits on, and the bytes do not go up twice', async () => {
    fail = 'post'
    await sendWaiting(api(), keeper)
    expect(floorChat.getSnapshot().book.waiting.map((one) => [one.clientEventId, one.media?.fileId ?? null])).toEqual([[photo.clientEventId, 'file-1'], [words.clientEventId, null]])
    fail = null
    calls = []
    await sendWaiting(api(), keeper)
    expect(calls.filter((call) => call === 'announce')).toEqual([])
    expect(floorChat.getSnapshot().book.waiting).toEqual([])
  })

  it('no longer on the phone: said once in its chat, and the words behind it still go', async () => {
    await keeper.drop(photo.clientEventId)
    await sendWaiting(api(), keeper)
    expect(floorChat.getSnapshot().refused).toEqual([{ key: KEY, text: '', code: 'GONE_FROM_PHONE' }])
    expect(calls).toEqual([`post ${words.clientEventId} null`])
  })

  it('stands in the feed as the message it will be, and in the person’s book after a reload; its address on the screen is not kept', () => {
    expect(waitingMessageOf({ ...photo, src: 'blob:x' })).toMatchObject({ kind: 'PHOTO', face: 'YOU', files: [{ kind: 'PHOTO', src: 'blob:x' }] })
    expect(waitingMessageOf({ ...photo, media: { kind: 'AUDIO', name: 'v.webm', seconds: 7 } })).toMatchObject({ kind: 'VOICE', files: [{ kind: 'AUDIO', src: null, seconds: 7 }] })
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    writeBook('w-1', withFileUp({ ...EMPTY_BOOK, waiting: [photo] }, photo.clientEventId, 'file-9'), storage)
    expect(kept.has(bookKey('w-1'))).toBe(true)
    expect(readBook('w-1', storage).waiting[0]!.media).toEqual({ kind: 'PHOTO', name: 'FLOOR-photo.jpg', seconds: null, fileId: 'file-9' })
  })
})
