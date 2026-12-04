import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { ApiClient, HttpMethod, RequestOptions } from '../../../lib/api/client'
import { ApiError } from '../../../lib/api/errors'
import { CATALOGUE, createTranslator, messagesFor } from '../../../lib/i18n/messages'
import { overrideOf, reasonReady } from '../../../lib/window-shell/override'
import { approveCorrection } from './api'
import { correctionWarningsOf, LABOUR_NAMESPACE, writeProblem } from './model'

/**
 * owr-s5-pr2b (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C38, a BUG fixed server side by owr-s5-ov-c3): the office's approval of a
 * floor correction (Production › Floor control › Labour & corrections, production.scan.correct) is judged by the site's checks; a STRICT
 * finding answers the override kit's 409 `override/<CODE>`. Before, the page said only "The rule refused this" (its refusal reader reads
 * `refusal/`). Now the ONE "Do it anyway…" window (DoItAnywayWindow) asks the reason in the page's words; its Approve closes the window
 * FIRST, then sends the same approval again with `override`. Cancel sends nothing; a `refusal/` stop stays the notice. Made-up data.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const t = (locale: 'en' | 'it') => createTranslator(locale, messagesFor(locale, [LABOUR_NAMESPACE])[LABOUR_NAMESPACE]!)
const CODES = ['MORE_THAN_PASSED', 'PREVIOUS_NOT_REPORTED', 'LESS_THAN_TAKEN'] as const
const ID = '0192f1a2-7b3c-7d4e-8f50-00000000c381'

const passable = (codes: readonly string[]) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, codes.map((code) => ({ path: `override/${code}`, message: `The API's words for ${code}.` })))
const hard = (code: string) => new ApiError('conflict', 409, 'conflict', 'Refused.', null, [{ path: `refusal/${code}`, message: 'Refused.' }])

/** A made-up office: it records each write (method, path, body, key) and answers it in turn (an Error is thrown). */
function office(answers: readonly unknown[]) {
  const writes: { method: HttpMethod; path: string; body: unknown; key: string | undefined }[] = []
  let next = 0
  const request = async <T,>(method: HttpMethod, path: string, options: RequestOptions<T> = {}): Promise<T> => {
    writes.push({ method, path, body: options.body, key: options.idempotencyKey })
    const value = answers[next++]
    if (value instanceof Error) throw value
    return (options.schema ? options.schema.parse(value) : value) as T
  }
  const api: ApiClient = { request, get: (path, options) => request('GET', path, options), post: (path, options) => request('POST', path, options), bytes: async () => { throw new Error('no files here') } }
  return { api, writes }
}

describe('owr-s5-pr2b (C38) — which refusal opens "Do it anyway…"', () => {
  it('each of the three STRICT checks, in the page\'s own words (en, it); several at once in order', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const code of CODES) expect(correctionWarningsOf(passable([code]), t(locale)), `${locale} ${code}`).toEqual([{ code, words: CATALOGUE[locale][LABOUR_NAMESPACE]![`refusal.${code}`] }])
    }
    expect(correctionWarningsOf(passable(['MORE_THAN_PASSED', 'LESS_THAN_TAKEN']), t('en'))?.map((warning) => warning.code)).toEqual(['MORE_THAN_PASSED', 'LESS_THAN_TAKEN'])
  })

  it('a code the page has no words for keeps the API\'s', () => {
    expect(correctionWarningsOf(passable(['SOMETHING_NEW']), t('en'))).toEqual([{ code: 'SOMETHING_NEW', words: "The API's words for SOMETHING_NEW." }])
  })

  it('a hard stop opens nothing and stays the notice it was: more than the bundle\'s garments, four eyes, decided already, a hard stop beside a warning', () => {
    for (const code of ['MORE_THAN_BUNDLE', 'SELF_APPROVAL', 'DECIDED_ALREADY']) {
      expect(correctionWarningsOf(hard(code), t('en')), code).toBeNull()
      expect(writeProblem(hard(code)), code).toEqual({ key: `refusal.${code}` })
    }
    const mixed = new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'override/MORE_THAN_PASSED', message: 'a' }, { path: 'refusal/MORE_THAN_BUNDLE', message: 'b' }])
    expect(correctionWarningsOf(mixed, t('en'))).toBeNull()
    expect(correctionWarningsOf(new ApiError('forbidden', 403, 'forbidden', 'No.'), t('en'))).toBeNull()
  })
})

describe('owr-s5-pr2b (C38) — the same approval again, with the reason', () => {
  it('TYPE the reason, THEN Approve: the first try is {}, the second the SAME body + override with the typed words', async () => {
    const desk = office([passable(['PREVIOUS_NOT_REPORTED']), { request: { id: 'request-9' } }])
    const caught = await approveCorrection(desk.api, ID, 'key-1').catch((error: unknown) => error)
    const warnings = correctionWarningsOf(caught, t('en'))!
    expect(warnings.map((warning) => warning.code)).toEqual(['PREVIOUS_NOT_REPORTED'])
    // The window: the person types first (held until 3 characters), then presses Approve.
    expect(reasonReady('ok')).toBe(false)
    const typed = '  The cutting table reports it this afternoon.  '
    expect(reasonReady(typed)).toBe(true)
    await approveCorrection(desk.api, ID, 'key-2', overrideOf(warnings, typed))
    const path = `/production/scans/corrections/${ID}/approve`
    expect(desk.writes.map((write) => [write.method, write.path, write.body])).toEqual([
      ['POST', path, {}],
      ['POST', path, { override: { reason: 'The cutting table reports it this afternoon.', codes: ['PREVIOUS_NOT_REPORTED'] } }],
    ])
  })
})

describe('owr-s5-pr2b (C38) — the page (pins)', () => {
  const page = read('./LabourPage.tsx')

  it('both doors to Approve (a row, the open record) go through ONE approval that opens the window on a passable refusal', () => {
    expect(page).toContain("if (item.kind === 'CORRECTION') approveCorrectionOf(item.id, key)")
    expect(page).toContain("if (openRecord.kind === 'CORRECTION') approveCorrectionOf(open.id, key)")
    expect(page).toContain('const warnings = correctionWarningsOf(error, t)\n        if (warnings) setAnyway({ id, open: key, warnings })\n        else refused(problem)')
    expect(page).toContain('onRefused(writeProblem(error), error)')
  })

  it('the window closes FIRST, then the same approval goes again with the override; Cancel sends nothing', () => {
    expect(page).toContain('      setAnyway(null)\n      approveCorrectionOf(held.id, held.open, override)')
    expect(page).toContain("<DoItAnywayWindow open={anyway !== null} onClose={() => setAnyway(null)} warnings={anyway?.warnings ?? []} act={{ words: t('verb.CORRECTION'), run: approveAnyway, busy }} />")
    // The record's keys (a, r) wait while the window is open over it.
    expect(page).toContain('if (!detail || !openRecord || anyway) return')
  })

  it('the act\'s words: the page\'s own Approve, in en and it', () => {
    expect(CATALOGUE.en[LABOUR_NAMESPACE]!['verb.CORRECTION']).toBe('Approve')
    expect(CATALOGUE.it[LABOUR_NAMESPACE]!['verb.CORRECTION']).toBe('Approva')
  })
})
