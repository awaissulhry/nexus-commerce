/** 🔴 The unsubscribe link of every review mail led to our sign-in page: no route stood at the address the mails name. */
import { afterEach, expect, it, vi } from 'vitest'
import { GET, POST } from './route'

const LINK = 'https://web.example/api/email/unsubscribe?token=TOKEN&channel=review-request'
const api = (response: Response) => { const f = vi.fn(async (_url: string, _init?: RequestInit) => response); vi.stubGlobal('fetch', f); vi.stubEnv('NEXUS_API_PROXY_TARGET', 'http://api.internal/'); return f }
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

it('🔴 the link is recorded by the server and leads to the page it names', async () => {
  const f = api(new Response(null, { status: 302, headers: { location: 'https://web.example/unsubscribed?channel=review-request&lang=de' } }))
  const answer = await GET(new Request(LINK, { headers: { 'user-agent': 'Mail', 'x-forwarded-for': '203.0.113.7' } }))
  expect([answer.status, answer.headers.get('location')]).toEqual([302, 'https://web.example/unsubscribed?channel=review-request&lang=de'])
  expect(f.mock.calls[0][0]).toBe('http://api.internal/api/email/unsubscribe?token=TOKEN&channel=review-request')
  expect(f.mock.calls[0][1]?.headers).toMatchObject({ 'x-forwarded-for': '203.0.113.7' })
})
it("🔴 the mail program's one click carries the token of the address", async () => {
  const f = api(Response.json({ ok: true }))
  const answer = await POST(new Request(LINK, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }))
  expect(answer.status).toBe(200)
  expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ token: 'TOKEN', channel: 'review-request' })
})
it('a refusal or a server that is away is never a yes', async () => {
  api(Response.json({ ok: false, error: 'invalid' }))
  expect((await POST(new Request(LINK, { method: 'POST' }))).status).toBe(400)
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('away') }))
  expect((await GET(new Request(LINK))).status).toBe(502)
})
