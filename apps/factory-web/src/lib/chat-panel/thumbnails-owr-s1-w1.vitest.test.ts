import { describe, expect, it } from 'vitest'
import { chatThumbnails } from '../../areas/_shared/record-thread/api'
import { portalMediaPort } from '../../portal/shell/thread/chat-media'
import type { ApiClient } from '../api/client'
import { chatPanelApiOf } from './api'

/**
 * owr-s1-w1 (the finish walk on the look copy, 2026-12-03): every chat photo showed as a broken picture in BOTH doors. The API answers a
 * local store's preview as a path on the API (`/local-files?token=…`, platform/files/port.ts); the page asked the WEB for it (404). The
 * three preview reads now put it through the app's own /api proxy (lib/api/browser-address), as the office's other file reads do; an
 * absolute address (R2) and a locked one (null) stay as they are.
 */

const answer = { items: [{ fileId: 'f1', url: '/local-files?token=abc', expiresAt: null }, { fileId: 'f2', url: 'https://r2.example/x?sig=1', expiresAt: null }, { fileId: 'f3', url: null, expiresAt: null }] }
const fake = { post: async () => answer, get: async () => answer, request: async () => answer } as unknown as ApiClient
const urls = (items: readonly { url: string | null }[]) => items.map((item) => item.url)
const WANT = ['/api/local-files?token=abc', 'https://r2.example/x?sig=1', null]

describe('owr-s1-w1: a chat photo preview of the local store is read through /api', () => {
  it('the office chat (record thread)', async () => {
    expect(urls((await chatThumbnails(fake, ['f1', 'f2', 'f3'])).items)).toEqual(WANT)
  })
  it('the portal chat (the thread media port)', async () => {
    expect(urls(await portalMediaPort(fake).thumbnails(['f1', 'f2', 'f3']))).toEqual(WANT)
  })
  it('the chat panel (search hits, chat info photos, the group picture), both doors', async () => {
    for (const door of ['office', 'portal'] as const) expect(urls((await chatPanelApiOf(fake, door).thumbnails(['f1', 'f2', 'f3'])).items)).toEqual(WANT)
  })
})
