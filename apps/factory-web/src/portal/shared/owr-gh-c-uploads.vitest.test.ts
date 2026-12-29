import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ApiError, issuePath, uploadsClosed } from '../../lib/api/errors'
import { uploadFailureOf } from '../customer/orders/ask-model'
import { refusalKey } from '../customer/returns/model'
import { sendRefusal } from '../supplier/documents/model'
import { writeProblem } from '../supplier/jobs/model'

/**
 * Glitch hunt C5–C8 (2026-12-07): with no virus scanner on the server, every upload from outside answers 503 with the issue
 * `refusal/UPLOADS_CLOSED`. The portal said "We cannot be reached right now", "Check your connection" or "No connection" —
 * untrue, and it never comes back by trying again. Now each screen says the gate and the way round (their contact at the factory), in the
 * person's language. Made-up words only.
 */

const API_EN = 'Photos and files cannot be added here yet. Please send them to your contact at the factory.'
const closed = new ApiError('unavailable', 503, 'not_ready', API_EN, null, [{ path: 'refusal/UPLOADS_CLOSED', message: API_EN }])
const busy = new ApiError('unavailable', 503, 'not_ready', 'The database is busy. Try again in a moment.', null, [], 2000)
const lost = new ApiError('unavailable', 0, 'network', 'The factory API could not be reached.')
const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it', ns: string): Record<string, any> => JSON.parse(read(`../../../messages/${locale}/${ns}.json`)) as Record<string, any>

describe('a refused upload is known by its issue, never by the status alone', () => {
  it('the gate is not a busy database nor a lost connection', () => {
    expect(uploadsClosed(closed)).toBe(true)
    expect(uploadsClosed(busy)).toBe(false)
    expect(uploadsClosed(lost)).toBe(false)
    expect(uploadsClosed(new Error('x'))).toBe(false)
  })

  it('each portal screen says the gate in its own words', () => {
    expect(refusalKey(closed)).toBe('photos.problem.closed')
    expect(refusalKey(lost)).toBe('problem.unavailable')
    expect(sendRefusal(closed.kind, closed.issues.map(issuePath))).toBe('upload.failed.closed')
    expect(sendRefusal(lost.kind, [])).toBe('upload.failed.network')
    expect(writeProblem(closed)).toEqual({ key: 'problem.uploadsClosed' })
    expect(writeProblem(lost)).toEqual({ key: 'problem.offline' })
    const fileWords = { network: 'the connection dropped', store: 'the store', refused: 'refused', closed: 'files cannot come in from outside yet' }
    expect(uploadFailureOf(closed, fileWords)).toBe('files cannot come in from outside yet')
    expect(uploadFailureOf(lost, fileWords)).toBe('the connection dropped')
  })

  it('the request and order file uploads pass the closed words; the request upload says them first', () => {
    for (const page of ['../customer/requests/RequestPage.tsx', '../customer/neworder/ComposePage.tsx']) expect(read(page)).toContain("closed: tc('files.failed.closed')")
    expect(read('../customer/orders/OrderPage.tsx')).toContain("closed: tc('files.failed.closed')")
    expect(read('../customer/requests/use-request-files.ts')).toContain('if (uploadsClosed(error) && words.closed) return words.closed')
  })
})

describe('the words, en + it', () => {
  it('true, with where the file goes instead, and no word of a virus: a customer would think their file is ill', () => {
    for (const locale of ['en', 'it'] as const) {
      expect(words(locale, 'portal-returns').photos.problem.closed, `${locale} returns`).toMatch(/^(?!.*virus).*(at the factory|in fabbrica)/is)
      expect(words(locale, 'portal-supplier-profile').upload.failed.closed, `${locale} documents`).toMatch(/^(?!.*virus).*(at the factory|in fabbrica)/is)
      expect(words(locale, 'portal-jobs').problem.uploadsClosed, `${locale} jobs`).toMatch(/^(?!.*virus).*(at the factory|in fabbrica)/is)
      expect(words(locale, 'request-compose').files.failed.closed, `${locale} compose`).toMatch(/^(?!.*virus).*(at the factory|in fabbrica)/is)
    }
  })
})
