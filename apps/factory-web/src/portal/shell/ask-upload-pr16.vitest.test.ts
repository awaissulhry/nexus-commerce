import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../lib/api/client'
import { ApiError } from '../../lib/api/errors'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { PortalTask } from './api'
import { askActOf, askUploadOpen, askUploadProblem, sendAsked } from './ask-upload' // PR-20: one helper for the four hand-asked verbs
import { keptAfterRead, taskGroupsOf, tasksInPlace } from './model'
import { AskUploadWindow } from './view/AskUploadWindow'

// The DS Modal opens only in a browser (a portal), so a static render of it is empty: here it draws in place (the repo's pattern).
vi.mock('../../lib/i18n/ds-parts', async (original) => {
  const { createElement: e } = await import('react')
  return { ...(await original<object>()), Modal: ({ title, footer, children }: Record<string, never>) => e('div', { role: 'dialog' }, title, children, footer) }
})

/**
 * PR-16 (video look CUS-02, "What waits for you" on the customer's Home at 3231b090ce):
 *  - a document the office asked for by hand (POST /partners/:partyId/tasks, kind UPLOAD_DOCUMENT) said "Upload" and only marked the
 *    request done — nothing went up. Now "Upload" opens a window: the file goes on the request's record through the portal's own files
 *    route and ONE message in its conversation, and only then is the request marked done;
 *  - marking a request done moved its row below the next one (the read after Done no longer holds it: it was added after the open ones),
 *    and Undo dropped it until the next read. Now it keeps its place.
 */

const UUID = (n: number) => `0190f0e2-1830-7000-8000-${String(n).padStart(12, '0')}`
const task = (n: number, over: Partial<PortalTask> = {}): PortalTask =>
  ({
    id: UUID(n),
    kind: 'ANSWER_MESSAGE',
    verb: { it: 'Rispondi', en: 'Answer' },
    words: { it: `Rispondete al nostro messaggio su #${n}`, en: `Answer our message on #${n}` },
    record: { type: 'SalesOrder', id: UUID(100 + n), label: `#${n}` },
    dueAt: null,
    due: 'NONE',
    askedBy: 'Office person',
    status: 'OPEN',
    area: 'home',
    version: 1,
    link: `/p/BRAND-ALPHA/open/SalesOrder/${UUID(100 + n)}#task:${UUID(n)}`,
    canMarkDone: true,
    canUndo: false,
    ...over,
  }) as PortalTask

describe('PR-16 · a request answered here keeps its place (CUS-02: the row jumped below the next one, and back on Undo)', () => {
  const upload = task(1, { kind: 'UPLOAD_DOCUMENT', verb: { it: 'Carica', en: 'Upload' }, words: { it: 'Caricate il documento richiesto per #1', en: 'Upload the document we asked for on #1' } })
  const answer = task(2)
  const later = task(3)

  it('done: the read after it no longer holds the request, and its row stays where it stood — the first, a middle, the last one', () => {
    const before = [upload, answer, later].map((row) => row.id)
    const doneFirst = { ...upload, status: 'DONE', canUndo: true }
    expect(tasksInPlace([answer, later], [doneFirst], before).map((row) => row.id)).toEqual(before)
    expect(tasksInPlace([upload, later], [{ ...answer, status: 'DONE' }], before).map((row) => row.id)).toEqual(before)
    expect(tasksInPlace([upload, answer], [{ ...later, status: 'DONE' }], before).map((row) => row.id)).toEqual(before)
    // The groups follow (one group per kind, first seen first): the UPLOAD_DOCUMENT group stays on top, not after Messages to answer.
    expect(taskGroupsOf(tasksInPlace([answer, later], [doneFirst], before), 'en', '/p/BRAND-ALPHA').map((group) => group.kind)).toEqual(['UPLOAD_DOCUMENT', 'ANSWER_MESSAGE'])
    // What main did: the done one after the open ones — the jump.
    expect(taskGroupsOf([answer, later, doneFirst], 'en', '/p/BRAND-ALPHA').map((group) => group.kind)).toEqual(['ANSWER_MESSAGE', 'UPLOAD_DOCUMENT'])
  })

  it('a new request of the read keeps the read’s order; a kept one the read holds again is shown once, from the read', () => {
    const fresh = task(4)
    expect(tasksInPlace([fresh, answer, later], [{ ...upload, status: 'DONE' }], [upload.id, answer.id, later.id]).map((row) => row.id)).toEqual([fresh.id, upload.id, answer.id, later.id])
    expect(tasksInPlace([upload, answer], [{ ...upload, status: 'OPEN' }], [upload.id, answer.id]).map((row) => row.id)).toEqual([upload.id, answer.id])
    // Never shown before (an answer from another tab): last.
    expect(tasksInPlace([answer], [{ ...later, status: 'DONE' }], []).map((row) => row.id)).toEqual([answer.id, later.id])
  })

  it('Undo: the request stays in its place as open until the next read shows it from the list (it is no longer kept then)', () => {
    const undone = { ...upload, status: 'OPEN', canUndo: false }
    // Between Undo and the next read, the old read (without it) is all there is: it stays in its place.
    expect(tasksInPlace([answer, later], [undone], [upload.id, answer.id, later.id]).map((row) => row.id)).toEqual([upload.id, answer.id, later.id])
    expect(keptAfterRead({ [upload.id]: undone, [answer.id]: { ...answer, status: 'DONE' } })).toEqual({ [answer.id]: { ...answer, status: 'DONE' } })
  })

  it('the frame draws the list in place and says Done only for a request done here that the read does not hold', () => {
    const shell = readFileSync(new URL('./PortalShell.tsx', import.meta.url), 'utf8')
    expect(shell).toContain('const shownTasks = tasksInPlace(openTasks, Object.values(recentlyDone), shownOrder.current)')
    expect(shell).not.toContain('const shownTasks = [...openTasks, ...Object.values(recentlyDone)')
    expect(shell).toContain("done: recentlyDone[row.id]?.status === 'DONE' && !openTasks.some((open) => open.id === row.id)")
    expect(shell).toContain('setRecentlyDone((current) => keptAfterRead(current))')
  })
})

describe('PR-16 · "Upload" on a document we asked for uploads it (CUS-02: it only marked the request done)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('a document asked for by hand opens the window; a request that opens its record keeps its link', () => {
    expect(askActOf({ kind: 'UPLOAD_DOCUMENT', canMarkDone: true })).toBe('UPLOAD')
    expect(askActOf({ kind: 'UPLOAD_DOCUMENT', canMarkDone: false })).toBeNull() // an expiring or refused document: its record's page
    // PR-20 (moved on purpose): an answer asked for by hand opens the window too (its own act; ask-verbs-pr20.vitest.test.ts).
    expect(askActOf({ kind: 'ANSWER_MESSAGE', canMarkDone: true })).toBe('ANSWER')
  })

  it('the frame opens the window for it instead of marking it done; the request is marked done only after the file went up', () => {
    const shell = readFileSync(new URL('./PortalShell.tsx', import.meta.url), 'utf8')
    const doneTask = shell.slice(shell.indexOf('const doneTask = async'), shell.indexOf('const askUploadTask'))
    expect(doneTask.indexOf('if (openAsk(task.id)) return')).toBeGreaterThan(0) // PR-20: the one door for the four hand-asked verbs
    expect(doneTask.indexOf('if (openAsk(task.id)) return')).toBeLessThan(doneTask.indexOf('await markDone(task)'))
    const send = shell.slice(shell.indexOf('const sendAskUpload = async'), shell.indexOf('const undoDone = async'))
    expect(send.indexOf('await sendAsked(api, askUploadTask, state)')).toBeGreaterThan(0)
    expect(send.indexOf('await sendAsked(api, askUploadTask, state)')).toBeLessThan(send.indexOf('await markDone(askUploadTask)'))
  })

  it('the file goes on the request’s record (its files route, stored, completed) and ONE message carries it with the note', async () => {
    const calls: { path: string; body: unknown }[] = []
    const api = {
      post: async (path: string, options: { body: unknown; schema?: { parse: (value: unknown) => unknown } }) => {
        calls.push({ path, body: options.body })
        const answer = path.endsWith('/files')
          ? { file: { id: UUID(900), status: 'PENDING' }, upload: { method: 'PUT', url: 'https://store.example/put/900', headers: {}, expiresAt: '2026-12-21T10:00:00.000Z' } }
          : path.endsWith('/complete')
            ? { file: { id: UUID(900), status: 'AVAILABLE' } }
            : { message: { id: UUID(901) } }
        return options.schema ? options.schema.parse(answer) : answer
      },
    } as unknown as ApiClient
    const puts: string[] = []
    vi.stubGlobal('fetch', async (url: string, init: { method: string }) => {
      puts.push(`${init.method} ${url}`)
      return { ok: true, status: 200 }
    })
    const file = new File([new TextEncoder().encode('%PDF-1.7 made-up')], 'reach-2026.pdf', { type: 'application/pdf' })
    const record = { type: 'Party', id: UUID(500), label: 'Racing Esempio' }
    await sendAsked(api, { record }, { act: 'UPLOAD', file, note: '  The 2026 declaration.  ', key: UUID(950) })
    expect(calls.map((call) => call.path)).toEqual([`/portal/threads/Party/${UUID(500)}/files`, `/portal/threads/Party/${UUID(500)}/files/${UUID(900)}/complete`, `/portal/threads/Party/${UUID(500)}/messages`])
    expect(calls[0]!.body).toMatchObject({ originalName: 'reach-2026.pdf', contentType: 'application/pdf', sizeBytes: 16 })
    expect(puts).toEqual(['PUT https://store.example/put/900'])
    expect(calls[2]!.body).toEqual({ body: 'The 2026 declaration.', attachments: [UUID(900)] })
    await expect(sendAsked(api, { record }, { act: 'UPLOAD', file: null, note: '', key: UUID(951) })).rejects.toThrow()
  })

  it('a refusal says the API’s own words; after the file went up, a retry only marks the request done', () => {
    expect(askUploadProblem(new ApiError('forbidden', 403, 'forbidden', 'Il vostro accesso non permette di aggiungere file.'), false)).toEqual({ words: 'Il vostro accesso non permette di aggiungere file.' })
    expect(askUploadProblem(new Error('network'), false)).toEqual({ key: 'tasks.upload.failed' })
    expect(askUploadProblem(new Error('network'), true)).toEqual({ key: 'tasks.upload.notDone' })
  })

  it('the window: its name, the request’s sentence, the file, the note, where it goes — in English and Italian, no raw key', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = renderToStaticMarkup(
        createElement(
          I18nProvider,
          { locale, messages: messagesFor(locale, ['portal', 'ds-words']) },
          createElement(AskUploadWindow, { model: { ...askUploadOpen(UUID(1)), what: locale === 'it' ? 'Caricate il documento richiesto per #1' : 'Upload the document we asked for on #1', held: null } }),
        ),
      )
      expect(html, locale).not.toMatch(/tasks\.upload\./)
      expect(html, locale).toContain(locale === 'it' ? 'Caricate il documento' : 'Upload the document')
      expect(html, locale).toContain(locale === 'it' ? 'Una nota per noi (facoltativa)' : 'A note for us (optional)')
      expect(html, locale).toContain('type="file"')
    }
  })
})
