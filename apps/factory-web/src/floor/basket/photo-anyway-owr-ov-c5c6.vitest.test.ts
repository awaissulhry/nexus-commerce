import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { ApiError, networkError } from '../../lib/api/errors'
import { createScopedTranslator, messagesFor } from '../../lib/i18n/messages'
import { taskProblemOf } from '../tasks/shared/task-api'
import { photoNoteTry, sendPhotoNote } from './api'
import { helpRead } from './help/fixtures'
import { PHOTO_NOTE_KIND, photoNotePayload, photoWarningsOf } from './photo/model'

/**
 * owr-ov-c5c6-web (design/finish-audit-2026-12-03 BLOCKS C64; owr-ov-c5's server): a photo note on a work order whose thread the office
 * closed. Before, the queued note was refused ("the note cannot be posted"). Now the Photo window sends the note ONLINE FIRST under one
 * client id; the kit's 409 `override/THREAD_CLOSED` opens the floor's "Do it anyway…" in the floor's words, and "Send the photo" sends
 * the SAME note (body, client id) with the reason — never queued. A network failure keeps the note on the phone as before. Made-up data.
 */

const CLOSED_WORDS = "This work order's thread is closed in the office. Post anyway: the note opens it again and the office is told."
const closed = (code = 'THREAD_CLOSED') => new ApiError('conflict', 409, 'conflict', 'Refused.', null, [{ path: `override/${code}`, message: CLOSED_WORDS }])
const say = (locale: 'en' | 'it' | 'ur') => createScopedTranslator(locale === 'ur' ? 'en' : locale, messagesFor(locale, ['floor-help2']), 'floor-help2')

/** The office as the phone meets it: each call's answer in turn (an error is thrown), and every request kept. */
function office(...answers: unknown[]) {
  const sent: { method: string; path: string; body: Record<string, unknown>; key: string | undefined }[] = []
  const api = {
    get: async () => ({}),
    request: async (method: string, path: string, options: { body: Record<string, unknown>; idempotencyKey?: string }) => {
      sent.push({ method, path, body: options.body, key: options.idempotencyKey })
      const answer = answers.shift()
      if (answer instanceof Error) throw answer
      return answer ?? { messageId: 'msg-1' }
    },
  } as unknown as ApiClient
  return { api, sent }
}

function phoneQueue() {
  const kept: { kind: string; payload: unknown; id: string | undefined }[] = []
  return { kept, queue: { enqueue: async (kind: string, payload: Record<string, unknown>, id?: string) => (kept.push({ kind, payload, id }), { clientEventId: id }) as never } }
}

describe('owr-ov-c5c6-web (C64) — a photo on a work order whose thread the office closed', () => {
  const payload = photoNotePayload({ ...helpRead(), place: { operationId: 'op-4' } }, 'file-1')

  it('sends the note online first under its client id: the office\'s 409 comes back with the kit\'s warnings, nothing kept on the phone', async () => {
    const { api, sent } = office(closed())
    const { queue, kept } = phoneQueue()
    const first = await sendPhotoNote(api, queue, true, payload, 'evt-photo-0001')
    expect(first.kept).toBeNull()
    expect(first.answer).toMatchObject({ ok: false, problem: { kind: 'refused', code: 'THREAD_CLOSED', warnings: [{ code: 'THREAD_CLOSED' }] } })
    expect(kept).toEqual([])
    expect(sent[0]).toMatchObject({ method: 'POST', path: `/production/floor-notes/work-orders/${String(payload.workOrderId)}`, key: 'evt-photo-0001' })
    expect(sent[0]!.body).toEqual({ tileCode: 'PHOTO', fileIds: ['file-1'], bundleId: payload.bundleId, workOrderOperationId: 'op-4', clientEventId: 'evt-photo-0001' })
  })

  it('"Send the photo" sends the SAME note (body, client id) with the reason and its code', async () => {
    const { api, sent } = office()
    const answer = await photoNoteTry(api, payload, 'evt-photo-0001', { reason: 'Shown to the team leader', codes: ['THREAD_CLOSED'] })
    expect(answer.ok).toBe(true)
    expect(sent[0]!.key).toBe('evt-photo-0001')
    expect(sent[0]!.body).toEqual({ tileCode: 'PHOTO', fileIds: ['file-1'], bundleId: payload.bundleId, workOrderOperationId: 'op-4', clientEventId: 'evt-photo-0001', override: { reason: 'Shown to the team leader', codes: ['THREAD_CLOSED'] } })
  })

  it('a network failure keeps the note on the phone as before: the same kind, payload and client id, never an override', async () => {
    const { api } = office(networkError(new Error('down')))
    const { queue, kept } = phoneQueue()
    const sent = await sendPhotoNote(api, queue, true, payload, 'evt-photo-0002')
    expect(sent.answer).toBeNull()
    expect(kept).toEqual([{ kind: PHOTO_NOTE_KIND, payload, id: 'evt-photo-0002' }])
  })

  it('says the warning in the floor\'s words (en, it, ur); a code it has no words for keeps the server\'s; a plain refusal opens no window', () => {
    expect(photoWarningsOf(taskProblemOf(closed()), say('en'))).toEqual([{ code: 'THREAD_CLOSED', words: 'The office closed the notes of this order. Send anyway: the photo opens them again and the office is told.' }])
    expect(photoWarningsOf(taskProblemOf(closed()), say('it'))![0]!.words).toMatch(/^L'ufficio ha chiuso le note/)
    expect(photoWarningsOf(taskProblemOf(closed('NEW_STOP')), say('en'))).toEqual([{ code: 'NEW_STOP', words: CLOSED_WORDS }])
    expect(photoWarningsOf(taskProblemOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'check/THREAD_CLOSED', message: 'x' }])), say('en'))).toBeNull()
    expect(photoWarningsOf({ kind: 'offline' }, say('en'))).toBeNull()
  })

  it('has the window\'s words in en, it and ur', () => {
    for (const locale of ['en', 'it', 'ur'] as const) {
      const file = JSON.parse(readFileSync(new URL(`../../../messages/${locale}/floor-help2.json`, import.meta.url), 'utf8')) as { photo: { send?: string; anyway?: Record<string, string> } }
      expect(file.photo.send, `${locale} photo.send`).toBeTruthy()
      expect(file.photo.anyway?.THREAD_CLOSED, `${locale} THREAD_CLOSED`).toBeTruthy()
    }
  })
})
