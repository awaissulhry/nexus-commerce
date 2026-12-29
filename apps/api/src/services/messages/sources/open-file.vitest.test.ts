/** Messages — a buyer's file (open-file.ts): only the two known places, only what it really is. No network, invented data. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const files = vi.hoisted(() => new Map<string, { name: string; sourceRef: string }>())
const own = vi.hoisted(() => ({ blob: null as string | null }))
vi.mock('../../../db.js', () => ({ default: { businessMail: { findFirst: async () => (own.blob ? { credentials: own.blob } : null) }, buyerMessageFile: { findFirst: async ({ where }: { where: { id: string } }) => files.get(where.id) ?? null } } }))
import { openBuyerFile } from './open-file.js'

const asked: [string, Record<string, string> | undefined, string | undefined][] = []
let answers: Record<string, () => Response> = {}
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('picture')])
beforeEach(() => {
  files.clear(); asked.length = 0; answers = {}
  vi.stubEnv('RESEND_API_KEY', 'test-key')
  vi.stubGlobal('fetch', vi.fn(async (url: URL, init: RequestInit) => { asked.push([String(url), init.headers as Record<string, string>, init.redirect]); return answers[String(url)]?.() ?? new Response('', { status: 404 }) }))
})
const PICTURE = 'https://i.ebayimg.com/00/s/x.jpg'

describe('from eBay', () => {
  it('a picture is shown; nothing in it may run, and it is not cached', async () => {
    files.set('f', { name: 'zip "x".jpg', sourceRef: PICTURE })
    answers[PICTURE] = () => new Response(JPG)
    const { body, headers } = await openBuyerFile('f')
    expect(body.equals(JPG)).toBe(true)
    expect(headers).toMatchObject({ 'Content-Type': 'image/jpeg', 'Content-Disposition': "inline; filename*=UTF-8''zip%20_x_.jpg", 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': expect.stringContaining('sandbox') })
    expect(asked).toEqual([[PICTURE, {}, 'error']])
  })
  it('a page that calls itself a picture is only a download', async () => {
    files.set('f', { name: 'foto.jpg', sourceRef: PICTURE })
    answers[PICTURE] = () => new Response('<html><script>alert(1)</script>', { headers: { 'content-type': 'image/jpeg' } })
    expect((await openBuyerFile('f')).headers).toMatchObject({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': expect.stringMatching(/^attachment/) })
  })
  it.each(['http://i.ebayimg.com/x.jpg', 'https://169.254.169.254/latest', 'https://i.ebayimg.com.evil.example/x', 'https://user@i.ebayimg.com/x', 'https://i.ebayimg.com:8443/x', 'https://evil.example/i.ebayimg.com', 'file:///etc/passwd'])('never asks %s', async (sourceRef) => {
    files.set('f', { name: 'x', sourceRef })
    await expect(openBuyerFile('f')).rejects.toMatchObject({ code: 'NOT_FOUND' })
    expect(asked).toEqual([])
  })
})

it('🔴 from a mail: the key of the business first (Settings › Mail); a mail that came in by the mailbox of the server is read with that key', async () => {
  vi.stubEnv('NEXUS_CREDENTIAL_ENC_KEY', Buffer.alloc(32, 7).toString('base64')); vi.stubEnv('NEXUS_KMS_KEY_ID', '')
  // The door knows its business; here the one of a server with one business.
  vi.stubEnv('NEXUS_WORKSPACES_ENABLED', '')
  own.blob = (await (await import('../../../lib/crypto.js')).encryptCredentials({ apiKey: 're_own_key' })).blob
  files.set('f', { name: 'foto.jpg', sourceRef: 'resend:email-1:file-1' })
  const at = 'https://api.resend.com/emails/receiving/email-1/attachments/file-1'
  answers['https://files.example.test/signed'] = () => new Response(JPG)
  let n = 0
  answers[at] = () => (n++ === 0 ? new Response('{}', { status: 404 }) : Response.json({ download_url: 'https://files.example.test/signed' }))
  try {
    expect((await openBuyerFile('f')).headers['Content-Type']).toBe('image/jpeg')
    expect(asked.map(([url, headers]) => [url, headers?.Authorization])).toEqual([[at, 'Bearer re_own_key'], [at, 'Bearer test-key'], ['https://files.example.test/signed', undefined]])
  } finally { own.blob = null }
})

it('from a mail: the key goes to the mail service only, never to the address of the file', async () => {
  files.set('f', { name: 'foto.jpg', sourceRef: 'resend:email-1:file-1' })
  answers['https://api.resend.com/emails/receiving/email-1/attachments/file-1'] = () => Response.json({ download_url: 'https://files.example.test/signed' })
  answers['https://files.example.test/signed'] = () => new Response(JPG)
  expect((await openBuyerFile('f')).headers['Content-Type']).toBe('image/jpeg')
  expect(asked.map(([url, headers]) => [url, headers?.Authorization])).toEqual([['https://api.resend.com/emails/receiving/email-1/attachments/file-1', 'Bearer test-key'], ['https://files.example.test/signed', undefined]])
})
it('too big, gone, unknown: a sentence, never a crash', async () => {
  files.set('f', { name: 'x', sourceRef: PICTURE })
  await expect(openBuyerFile('f')).rejects.toMatchObject({ code: 'NOT_FOUND' })
  answers[PICTURE] = () => new Response(Buffer.alloc(26 * 1024 * 1024))
  await expect(openBuyerFile('f')).rejects.toMatchObject({ code: 'TOO_BIG', statusCode: 413 })
  await expect(openBuyerFile('nope')).rejects.toMatchObject({ code: 'NOT_FOUND' })
})
