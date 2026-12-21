import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { ApiError, networkError } from '../../lib/api/errors'
import { CATALOGUE, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { askActOf, askMissing, askUploadOpen, askUploadProblem, sendAsked, type AskAct } from './ask-upload'
import { AskUploadWindow } from './view/AskUploadWindow'

// The DS Modal opens only in a browser (a portal), so a static render of it is empty: here it draws in place (the repo's pattern).
vi.mock('../../lib/i18n/ds-parts', async (original) => {
  const { createElement: e } = await import('react')
  return { ...(await original<object>()), Modal: ({ title, footer, children }: Record<string, never>) => e('div', { role: 'dialog' }, title, children, footer) }
})

/**
 * PR-20 (video build; after PR-16's Upload): the office asks a partner by hand (POST /partners/:partyId/tasks, ASKABLE_KINDS) for an
 * answer, measurements or progress too — and on main each verb on Home, Waiting for you and the supplier's Home only marked the request
 * done: nothing reached the office. Now each verb does what it says, through PR-16's window and flow, before the request is done:
 *   Answer            → the answer, ONE message in the asked record's conversation
 *   Send measurements → the measurement sheet on the record ("This is a measurement sheet": MEASUREMENTS) with one message
 *   Report progress   → a short note as one message, with a photo if one is picked
 * A request another command closes (a workshop's progress on a job, a floor question: `canMarkDone` false) keeps its link.
 */

const UUID = (n: number) => `0190f0e2-1830-7000-8000-${String(n).padStart(12, '0')}`
const ORDER = UUID(500)
const record = { type: 'SalesOrder', id: ORDER, label: 'Your order 40' }

/** A fake API that keeps every call (path, body, key) and answers as the portal's routes do. */
function fakeApi() {
  const calls: { path: string; body: unknown; key: string | undefined }[] = []
  const api = {
    post: async (path: string, options: { body: unknown; idempotencyKey?: string }) => {
      calls.push({ path, body: options.body, key: options.idempotencyKey })
      if (path.endsWith('/files')) return { file: { id: UUID(900), status: 'PENDING' }, upload: { method: 'PUT', url: 'https://store.example/put/900', headers: {}, expiresAt: '2026-12-21T10:00:00.000Z' } }
      if (path.endsWith('/complete')) return { file: { id: UUID(900), status: 'AVAILABLE' } }
      return { message: { id: UUID(901) } }
    },
  } as unknown as ApiClient
  return { api, calls }
}
const puts: string[] = []
const stubStore = () =>
  vi.stubGlobal('fetch', async (url: string, init: { method: string }) => {
    puts.push(`${init.method} ${url}`)
    return { ok: true, status: 200 }
  })
const pdf = (name: string) => new File([new TextEncoder().encode('%PDF-1.7 made-up')], name, { type: 'application/pdf' })
const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], name, { type: 'image/jpeg' })
const files = `/portal/threads/SalesOrder/${ORDER}/files`
const messages = `/portal/threads/SalesOrder/${ORDER}/messages`

describe('PR-20 · each verb asked for by hand opens the window (on main it only marked the request done)', () => {
  it('Answer, Send measurements, Report progress and Upload: the office’s own asks (the partner closes them) — each its act', () => {
    expect(askActOf({ kind: 'ANSWER_MESSAGE', canMarkDone: true })).toBe('ANSWER')
    expect(askActOf({ kind: 'SEND_MEASUREMENTS', canMarkDone: true })).toBe('MEASUREMENTS')
    expect(askActOf({ kind: 'REPORT_PROGRESS', canMarkDone: true })).toBe('PROGRESS')
    expect(askActOf({ kind: 'UPLOAD_DOCUMENT', canMarkDone: true })).toBe('UPLOAD')
  })

  it('a request another command closes keeps its link (a workshop’s progress on a job, a floor question); other kinds never open it', () => {
    expect(askActOf({ kind: 'REPORT_PROGRESS', canMarkDone: false })).toBeNull()
    expect(askActOf({ kind: 'ANSWER_MESSAGE', canMarkDone: false })).toBeNull()
    expect(askActOf({ kind: 'CONFIRM_KIT', canMarkDone: true })).toBeNull()
    expect(askActOf({ kind: 'toString', canMarkDone: true })).toBeNull()
  })

  it('the frame: the verb opens the window for its act before anything is marked done; a page’s own row opens the same window', () => {
    const shell = readFileSync(new URL('./PortalShell.tsx', import.meta.url), 'utf8')
    const open = shell.slice(shell.indexOf('const askActFor = '), shell.indexOf('const markDone = async'))
    expect(open).toContain('return task ? askActOf(task) : null')
    expect(open).toContain('setAskUpload(askUploadOpen(taskId, act))')
    const doneTask = shell.slice(shell.indexOf('const doneTask = async'), shell.indexOf('const askUploadTask'))
    expect(doneTask.indexOf('if (openAsk(task.id)) return')).toBeLessThan(doneTask.indexOf('await markDone(task)'))
    const send = shell.slice(shell.indexOf('const sendAskUpload = async'), shell.indexOf('const undoDone = async'))
    expect(send).toContain('askMissing(state) !== null) return')
    expect(send.indexOf('await sendAsked(api, askUploadTask, state)')).toBeLessThan(send.indexOf('await markDone(askUploadTask)'))
    expect(send.indexOf('await markDone(askUploadTask)')).toBeLessThan(send.indexOf('askAfter.current?.()'))
    expect(shell).toContain('askAct: askActFor, onAsk: (taskId, after) => void openAsk(taskId, after)')
  })
})

describe('PR-20 · the thing goes on the asked record first', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    puts.length = 0
  })

  it('Answer: ONE message with the answer in the record’s conversation, under the window’s own key (a retry posts once); no file', async () => {
    const { api, calls } = fakeApi()
    await sendAsked(api, { record }, { act: 'ANSWER', file: pdf('ignored.pdf'), note: '  Yes, the 12th works for us.  ', key: UUID(950) })
    expect(calls).toEqual([{ path: messages, body: { body: 'Yes, the 12th works for us.' }, key: UUID(950) }])
    await expect(sendAsked(api, { record }, { act: 'ANSWER', file: null, note: '   ', key: UUID(951) })).rejects.toThrow()
    expect(calls).toHaveLength(1)
  })

  it('Send measurements: the sheet on the record ticked as a measurement sheet, stored, completed, then ONE message with the note', async () => {
    const { api, calls } = fakeApi()
    stubStore()
    await sendAsked(api, { record }, { act: 'MEASUREMENTS', file: pdf('rider-sizes.pdf'), note: ' For the two riders. ', key: UUID(952) })
    expect(calls.map((call) => call.path)).toEqual([files, `${files}/${UUID(900)}/complete`, messages])
    expect(calls[0]!.body).toMatchObject({ originalName: 'rider-sizes.pdf', contentType: 'application/pdf', measurementSheet: true })
    expect(puts).toEqual(['PUT https://store.example/put/900'])
    expect(calls[2]!.body).toEqual({ body: 'For the two riders.', attachments: [UUID(900)] })
    await expect(sendAsked(api, { record }, { act: 'MEASUREMENTS', file: null, note: 'no sheet', key: UUID(953) })).rejects.toThrow()
    expect(calls).toHaveLength(3)
  })

  it('Report progress: the note alone is ONE message; with a photo, the photo (not a sheet) and the note in ONE message', async () => {
    const alone = fakeApi()
    await sendAsked(alone.api, { record }, { act: 'PROGRESS', file: null, note: 'Cutting done, sewing starts Monday.', key: UUID(954) })
    expect(alone.calls).toEqual([{ path: messages, body: { body: 'Cutting done, sewing starts Monday.' }, key: UUID(954) }])
    const withPhoto = fakeApi()
    stubStore()
    await sendAsked(withPhoto.api, { record }, { act: 'PROGRESS', file: jpeg('cutting.jpg'), note: 'Cutting done.', key: UUID(955) })
    expect(withPhoto.calls.map((call) => call.path)).toEqual([files, `${files}/${UUID(900)}/complete`, messages])
    expect(withPhoto.calls[0]!.body).toMatchObject({ originalName: 'cutting.jpg', contentType: 'image/jpeg' })
    expect(withPhoto.calls[0]!.body).not.toHaveProperty('measurementSheet')
    expect(withPhoto.calls[2]!.body).toEqual({ body: 'Cutting done.', attachments: [UUID(900)] })
    await expect(sendAsked(alone.api, { record }, { act: 'PROGRESS', file: jpeg('only.jpg'), note: ' ', key: UUID(956) })).rejects.toThrow()
  })

  it('what is still missing holds the act (with its reason): the file of an upload or a sheet, the words of an answer or a progress note', () => {
    const state = (act: AskAct, over: { file?: File | null; note?: string; sent?: boolean } = {}) => ({ ...askUploadOpen(UUID(1), act, UUID(2)), ...over })
    expect(askMissing(state('ANSWER'))).toBe('needWords')
    expect(askMissing(state('ANSWER', { note: 'Yes.' }))).toBeNull()
    expect(askMissing(state('MEASUREMENTS', { note: 'a note only' }))).toBe('needFile')
    expect(askMissing(state('MEASUREMENTS', { file: pdf('s.pdf') }))).toBeNull()
    expect(askMissing(state('PROGRESS', { file: jpeg('p.jpg') }))).toBe('needWords')
    expect(askMissing(state('PROGRESS', { note: 'Half sewn.' }))).toBeNull() // the photo is optional
    expect(askMissing(state('UPLOAD'))).toBe('needFile')
    expect(askMissing(state('ANSWER', { sent: true }))).toBeNull() // sent: only "Mark as done" is left
  })

  it('a refusal says the API’s own words; a lost connection and anything else ours, by the act; after it went, a retry only marks done', () => {
    expect(askUploadProblem(new ApiError('forbidden', 403, 'forbidden', 'Non potete scrivere qui.'), false, 'ANSWER')).toEqual({ words: 'Non potete scrivere qui.' })
    expect(askUploadProblem(networkError(new Error('offline')), false, 'ANSWER')).toEqual({ key: 'tasks.answer.failed' })
    expect(askUploadProblem(new Error('x'), false, 'MEASUREMENTS')).toEqual({ key: 'tasks.measurements.failed' })
    expect(askUploadProblem(new Error('x'), true, 'PROGRESS')).toEqual({ key: 'tasks.progress.notDone' })
  })
})

describe('PR-20 · the window says each act in English and Italian', () => {
  const draw = (act: AskAct, locale: 'en' | 'it', over: { mayFile?: boolean; sent?: boolean } = {}) =>
    renderToStaticMarkup(
      createElement(
        I18nProvider,
        { locale, messages: messagesFor(locale, ['portal', 'ds-words']) },
        createElement(AskUploadWindow, { model: { ...askUploadOpen(UUID(1), act, UUID(2)), what: 'The request', held: null, ...over } }),
      ),
    )

  it('Answer: the answer, no file; Send the answer', () => {
    const en = draw('ANSWER', 'en')
    for (const words of ['Answer our message', 'Your answer', 'Send the answer', 'reaches us in the conversation where we asked']) expect(en, words).toContain(words)
    expect(en).not.toContain('type="file"')
    const it = draw('ANSWER', 'it')
    for (const words of ['Rispondete al nostro messaggio', 'La vostra risposta', 'Invia la risposta']) expect(it, words).toContain(words)
  })

  it('Send measurements: the measurement sheet and a note', () => {
    const en = draw('MEASUREMENTS', 'en')
    for (const words of ['Send the measurements', 'The measurement sheet', 'A note for us (optional)', 'as a measurement sheet']) expect(en, words).toContain(words)
    expect(en).toContain('type="file"')
    expect(draw('MEASUREMENTS', 'it')).toContain('La scheda delle misure')
  })

  it('Report progress: how far it is, and a photo for who may add files (none for who may not)', () => {
    const en = draw('PROGRESS', 'en')
    for (const words of ['Report the progress', 'How far it is', 'A photo (optional)']) expect(en, words).toContain(words)
    expect(en).toMatch(/type="file"[^>]*accept="image\/\*"|accept="image\/\*"[^>]*type="file"/)
    expect(draw('PROGRESS', 'en', { mayFile: false })).not.toContain('type="file"')
    expect(draw('PROGRESS', 'it')).toContain("Comunicate l&#x27;avanzamento")
  })

  it('no raw key in any act or language; sent, the act is "Mark as done"; EN and IT hold the same words', () => {
    for (const act of ['UPLOAD', 'MEASUREMENTS', 'ANSWER', 'PROGRESS'] as const) {
      for (const locale of ['en', 'it'] as const) {
        expect(draw(act, locale), `${act} ${locale}`).not.toMatch(/tasks\.(upload|measurements|answer|progress)\./)
        expect(draw(act, locale, { sent: true }), `${act} ${locale}`).toContain(locale === 'en' ? 'Mark as done' : 'Segna come fatta')
      }
    }
    const keys = (locale: 'en' | 'it') => Object.keys(CATALOGUE[locale].portal ?? {}).filter((key) => /^tasks\.(measurements|answer|progress)\./.test(key)).sort()
    expect(keys('en').length).toBeGreaterThanOrEqual(30)
    expect(keys('it')).toEqual(keys('en'))
  })
})
