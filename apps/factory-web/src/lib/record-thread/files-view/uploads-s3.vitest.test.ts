import { createElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../api/client'
import { ApiError, apiErrorFrom, networkError } from '../../api/errors'
import { LOCALES } from '../../i18n/locales'
import { createTranslator, messagesFor } from '../../i18n/messages'
import { render, textOf } from '../parts/testing'
import type { OrderFilesRead } from './model'
import { uploadTurns } from './upload-turns'
import { useFileUpload } from './use-file-upload'
import { actRefusalOf, removalNoticeOf, useTileRemoval } from './use-tile-removal'
import { OrderFilesBody } from './view/FilesView'
import { useOrderFiles } from '../../../areas/_shared/record-thread/use-order-files'

// The store's PUT is a browser's: here it answers at once (no network).
vi.mock('../../../record-panels/store', async (original) => ({ ...(await original<typeof import('../../../record-panels/store')>()), putToStore: () => Promise.resolve() }))

/**
 * s3-files, the lead's review of PR 1 (owner round 12-17): several files at once — what was not added by name, the others on the order, a
 * file the virus check holds, files dropped while others go; a refusal in the server's own words ("Try again" only for a fault that
 * passes); no Put back on a page that is held. The hooks run as they are (drawn once on the server: their effects do not). Made-up data.
 */
const words = (locale: (typeof LOCALES)[number]) => createTranslator(locale, messagesFor(locale, ['record-thread-files-view'])['record-thread-files-view'] ?? {})
const ORDER = '00000000-0000-7000-8000-000000000901'
const READ: OrderFilesRead = { order: { id: ORDER, number: 'SEED-SO-0002' }, groups: [], total: 0, truncated: false }
/** What a hook gives when drawn once. */
function held<T>(hook: () => T): T {
  let seen: T | null = null
  const Probe = () => {
    seen = hook()
    return null
  }
  render(createElement(Probe))
  return seen as T
}
const pdf = (name: string) => new File(['%PDF-1.7 made up'], name, { type: 'application/pdf' })
const settle = async (done: () => boolean) => {
  for (let turn = 0; turn < 200 && !done(); turn++) await new Promise((next) => setTimeout(next, 2))
}

describe('s3-files: files dropped while others go up wait their turn (none is lost)', () => {
  it('one run: what comes while it goes is sent after it, in order; with nothing going the caller starts a run; a run that breaks lets the next one start', async () => {
    const turns = uploadTurns<string>()
    expect(turns.join('lost?')).toBe(false)
    const sent: string[] = []
    await turns.run('a', async (turn) => {
      sent.push(turn)
      if (turn === 'a') expect([turns.join('b'), turns.join('c')]).toEqual([true, true])
    })
    expect(sent).toEqual(['a', 'b', 'c'])
    expect(turns.join('d')).toBe(false)
    await expect(turns.run('e', () => Promise.reject(new Error('broken')))).rejects.toThrow('broken')
    expect(turns.join('f')).toBe(false)
  })

  const announced: { name: string; record: string }[] = []
  let statusOf: (name: string) => string = () => 'AVAILABLE'
  const api = {
    post: async (path: string, init: { body?: Record<string, unknown> }) => {
      const complete = /^\/files\/([^/]+)\/complete$/.exec(path)
      if (complete) return { file: { id: complete[1]!, status: statusOf(decodeURIComponent(complete[1]!)) } }
      const body = init.body as { originalName: string; recordId: string }
      announced.push({ name: body.originalName, record: body.recordId })
      if (body.originalName.startsWith('bad')) throw new ApiError('invalid', 400, 'validation_failed', 'Made-up refusal.')
      return { file: { id: body.originalName }, upload: { url: 'https://store.invalid/x', method: 'PUT', headers: {}, expiresAt: '2026-12-17T10:00:00Z' } }
    },
  } as unknown as ApiClient
  beforeEach(() => {
    announced.length = 0
    statusOf = () => 'AVAILABLE'
  })

  it('the office (Add files, a drop): a second drop goes right after the first, on the same order; each answer is kept', async () => {
    const done: string[][] = []
    const upload = held(() =>
      useFileUpload(api, {
        companyId: null,
        record: { type: 'SalesOrder', id: ORDER },
        partyId: null,
        choices: { kinds: ['ATTACHMENT'], audiences: ['OFFICE'] },
        onDone: (result) => done.push([...result.fileIds]),
      }),
    )
    upload.sendNow([pdf('one.pdf'), pdf('bad.pdf')])
    upload.sendNow([pdf('two.pdf')])
    upload.sendNow([])
    await settle(() => done.length === 2)
    expect(announced.map((one) => one.name)).toEqual(['one.pdf', 'bad.pdf', 'two.pdf'])
    expect(announced.every((one) => one.record === ORDER)).toBe(true)
    expect(done).toEqual([['one.pdf'], ['two.pdf']])
  })
})

describe('s3-files: the office says which files were not added, and that the others are on the order', () => {
  it('in both languages: the name and why, the others once; a held file by name, never "on the order"', () => {
    for (const locale of LOCALES) {
      const t = words(locale)
      const draw = (uploadOutcome: { refused: { name: string; reason: string }[]; held: string[]; added?: number }) => textOf(render(createElement(OrderFilesBody, { model: { read: READ, problem: null, selected: [], canShare: false, uploadOutcome }, party: null }), locale))
      const others = t('refused.others', { count: 2 })
      const refused = draw({ refused: [{ name: 'X.pdf', reason: 'made-up reason' }], held: ['Y.pdf'], added: 2 })
      for (const said of [t('refused.title', { count: 1 }), 'X.pdf : made-up reason', others, t('upload.heldTitle', { count: 1 }), 'Y.pdf']) expect(refused, `${locale}: ${said}`).toContain(said)
      expect(refused.split(others), locale).toHaveLength(2)
      expect(draw({ refused: [], held: ['Y.pdf'], added: 1 })).toContain(t('refused.others', { count: 1 }))
      for (const alone of [draw({ refused: [{ name: 'X.pdf', reason: 'made-up reason' }], held: [], added: 0 }), draw({ refused: [], held: ['Y.pdf'] })]) expect(alone, locale).not.toContain(others)
    }
    expect([words('en')('refused.others', { count: 1 }), words('en')('refused.others', { count: 2 })]).toEqual(['The other file is on the order.', 'The others are on the order.'])
  })
})

describe('s3-files: a Remove or a Put back that does not go through says why; "Try again" only for a fault that passes', () => {
  const answer = (status: number, message: string | null, issues: unknown[] = []) => apiErrorFrom(status, message === null ? null : { error: { code: 'conflict', message, issues } })
  const CLOSED = { en: 'This order is closed or cancelled: its files no longer change.', it: 'Questo ordine è chiuso o annullato: i suoi file non cambiano più.' }

  it('403 and 409: the server\'s own sentence (its refusal\'s first); no network, 429 and 5xx: a fault that passes; 404: gone', () => {
    expect(actRefusalOf(answer(409, CLOSED.it))).toEqual({ why: 'words', words: CLOSED.it })
    expect(actRefusalOf(answer(403, 'Made-up.', [{ path: 'refusal/NO_UPLOAD', message: 'Non potete aggiungere file.' }]))).toEqual({ why: 'words', words: 'Non potete aggiungere file.' })
    for (const passing of [networkError(new Error('down')), answer(429, 'Slow down.'), answer(500, 'Broken.'), answer(503, 'Busy.'), answer(502, null), new TypeError('failed to fetch')]) expect(actRefusalOf(passing)).toEqual({ why: 'again' })
    expect(actRefusalOf(answer(404, 'File not found.'))).toEqual({ why: 'gone' })
    for (const none of [answer(409, null), answer(400, 'Wrong.'), answer(401, 'Sign in first.')]) expect(actRefusalOf(none)).toEqual({ why: 'no' })
  })

  it('the hook tells its page once for all the files, in words that exist in both languages', async () => {
    const tell = async (act: 'remove' | 'putBack', errors: readonly unknown[]) => {
      const notify = vi.fn()
      let reads = 0
      const left = [...errors]
      const send = () => Promise.reject(left.shift())
      const removal = held(() => useTileRemoval({ remove: send, putBack: send, reload: () => reads++, notify }))
      removal[act](errors.map((_, index) => `file-${index}`))
      await settle(() => reads === 1)
      expect(notify).toHaveBeenCalledTimes(1)
      return notify.mock.calls[0]![0] as ReturnType<typeof removalNoticeOf>
    }
    for (const locale of LOCALES) {
      const t = words(locale)
      const say = (notice: ReturnType<typeof removalNoticeOf>) => t(notice.key, notice.params)
      const closed = answer(409, CLOSED[locale === 'it' ? 'it' : 'en'])
      const refused = say(await tell('remove', [closed, networkError(new Error('down')), closed]))
      expect(refused.split(closed.message), locale).toHaveLength(2) // the same sentence once
      expect(refused).not.toMatch(/try again|riprova/i)
      expect(say(await tell('putBack', [closed]))).toContain(closed.message)
      expect(say(await tell('putBack', [answer(503, 'Busy.')]))).toMatch(/try again|riprova/i)
      for (const act of ['remove', 'putBack'] as const) {
        const plain = say(await tell(act, [answer(409, null)]))
        expect(plain).not.toMatch(/try again|riprova|\{|tiles\./i)
      }
      expect(say(await tell('remove', [answer(404, 'File not found.')]))).toBe(t('acts.problem.notFound'))
    }
  })
})

describe('s3-files: Put back is no dead button', () => {
  it('the office page gives it only when the files are not Read-only', () => {
    const page = (readOnly: boolean) => held(() => useOrderFiles({} as ApiClient, { orderId: ORDER, enabled: false, partyId: null, canShare: false, readOnly }))
    expect(page(false).actions.onPutBack).toBeTypeOf('function')
    expect(page(true).actions.onPutBack).toBeUndefined()
  })
})
