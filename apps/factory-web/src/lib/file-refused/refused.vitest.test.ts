import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DOES_NOT_OPEN, DOES_NOT_OPEN_PATH } from '@nexus/factory-domain/files/opens'
import { createApiClient } from '../api/client'
import { fileRefusedOf, onFileRefused, type FileRefused } from './refused'

/** A file that nobody can open: the server says no in words, and every page says them at its foot, whatever its own line says. */

const no = (issues: unknown[]) => new Response(JSON.stringify({ error: { code: 'validation_failed', message: DOES_NOT_OPEN.picture.en, requestId: 'r', issues } }), { status: 400, headers: { 'content-type': 'application/json' } })
const words = DOES_NOT_OPEN.picture
const refusal = [{ path: DOES_NOT_OPEN_PATH, message: words.en, words }]

async function sent(issues: unknown[]): Promise<{ heard: FileRefused[]; error: Error }> {
  const heard: FileRefused[] = []
  const stop = onFileRefused((said) => heard.push(said))
  const api = createApiClient({ baseUrl: '/api', fetch: async () => no(issues) })
  const error = await api.post('/files/f-1/complete', { body: {} }).then(() => Promise.reject(new Error('taken')), (cause: Error) => cause)
  stop()
  return { heard, error }
}

afterEach(() => void vi.unstubAllGlobals())

describe('a file that was sent and cannot be opened', () => {
  it('is heard on the page, once for each file, and the page’s own code gets the error as before', async () => {
    const { heard, error } = await sent(refusal)
    expect(heard).toEqual([words])
    expect(fileRefusedOf(error)).toEqual(words)
    expect(error).toMatchObject({ kind: 'invalid', status: 400 })
  })

  it('a page that shows the message shows it in its own language', async () => {
    expect((await sent(refusal)).error.message).toBe(words.en)
    vi.stubGlobal('document', { documentElement: { lang: 'it' } })
    expect((await sent(refusal)).error.message).toBe(words.it)
  })

  it('any other no is not heard here, and nobody hears after they left', async () => {
    expect((await sent([{ path: 'body/note', message: 'Too long.' }])).heard).toEqual([])
    const heard: FileRefused[] = []
    onFileRefused((said) => heard.push(said))()
    await sent(refusal)
    expect(heard).toEqual([])
  })

  it('the office, the portal and the pages of a link have the place that says it', () => {
    const source = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8')
    expect(source('lib/undo/place.tsx')).toContain('onFileRefused(')
    expect(source('shell/office/OfficeShell.tsx')).toContain('<ToastPlace ')
    expect(source('portal/shell/PortalShell.tsx')).toContain('<ToastPlace ')
    expect(source('app/(links)/layout.tsx')).toContain('<OwnToasts byLink>')
  })
})
