/**
 * The shared mail sender never puts a character an HTTP header cannot carry in a header, and never strips one.
 *
 * Live (the daily Claude ads report e-mail): "Cannot convert argument to a ByteString because the character at index 10
 * has a value of 8230 which is greater than 255". 8230 is "…". The request's only dynamic header is
 * `Authorization: Bearer <key>`: "Bearer " is 7 characters and "re_" 3, so index 10 is the 4th character of a shortened
 * placeholder key "re_…" — the report text (subject "Claude ads · Xavia Racing — …") goes in the JSON body. Proven here:
 *   · the exact error comes from that header, and the key is refused (named, never echoed) before fetch;
 *   · a report with "…", "€", "à" in its subject, sender name and bodies is sent: every request header is a ByteString
 *     (the mock builds `new Headers`, which throws as fetch does), and the text arrives in the JSON body as written;
 *   · the message's own extra headers (raw mail header lines, ASCII by law) are RFC 2047 encoded, and decode back whole.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// No business made a mail service of its own here: the lines of the server count, word for word as before (its own one: mail-service test).
vi.mock('../../db.js', () => ({ default: { businessMail: { findFirst: async () => null, updateMany: async () => ({ count: 0 }) } } }))
import { autoBuyerMailsOn, isStandInAddress, mailRefusedWords, mailsHeldWords, mailsLeave, sendEmail, sendsAs, mailHeaderValue, __test } from './transport.js'

const saved = { enable: process.env.NEXUS_ENABLE_OUTBOUND_EMAILS, key: process.env.RESEND_API_KEY, from: process.env.NEXUS_EMAIL_FROM, more: process.env.NEXUS_EMAIL_DOMAINS, fetch: globalThis.fetch }
let calls: Array<{ headers: Headers; body: Record<string, unknown> }> = []

beforeEach(() => {
  calls = []
  process.env.NEXUS_ENABLE_OUTBOUND_EMAILS = 'true'
  process.env.RESEND_API_KEY = 're_Test1234567890abcdef'
  process.env.NEXUS_EMAIL_FROM = 'Nexus <mail@example.com>'
  process.env.NEXUS_EMAIL_DOMAINS = 'example.test'
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    // Exactly what fetch does with a header value: a character above 255 throws "Cannot convert argument to a ByteString".
    const headers = new Headers(init?.headers)
    calls.push({ headers, body: JSON.parse(String(init?.body)) })
    return new Response(JSON.stringify({ id: 'msg-1' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
})
afterEach(() => {
  globalThis.fetch = saved.fetch
  for (const [k, v] of [['NEXUS_ENABLE_OUTBOUND_EMAILS', saved.enable], ['RESEND_API_KEY', saved.key], ['NEXUS_EMAIL_FROM', saved.from], ['NEXUS_EMAIL_DOMAINS', saved.more]] as const) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
})

/** RFC 2047 "B" encoded-words back to text (what a mail client does). */
const decode = (v: string) => v.replace(/=\?UTF-8\?B\?([A-Za-z0-9+/=]*)\?=(?:\s+(?==\?UTF-8\?B\?))?/g, (_m, b64: string) => Buffer.from(b64, 'base64').toString('utf8'))
const REPORT = {
  to: ['owner@example.com'],
  subject: 'Claude ads · Xavia Racing — 3 ran, 2 wait for you · 1 problem…',
  from: 'Xavia Società à <ship@example.com>',
  html: '<p>Spesa €12,50 — più vendite… già</p>',
  text: 'Spesa €12,50 — più vendite… già',
  tag: 'claude-ads-run',
}

describe('the live error came from the key in the Authorization header, not from the report', () => {
  it('🔴 "Bearer re_…" is the exact error: the character at index 10, value 8230', () => {
    expect(() => new Headers({ Authorization: 'Bearer re_…' }))
      .toThrow('Cannot convert argument to a ByteString because the character at index 10 has a value of 8230 which is greater than 255')
  })

  it('a placeholder key is refused before fetch, named and never echoed', async () => {
    process.env.RESEND_API_KEY = 're_…'
    const r = await sendEmail(REPORT)
    expect(r).toMatchObject({ ok: false, provider: 'resend', dryRun: false })
    expect(r.error).toContain('RESEND_API_KEY is not a real key')
    expect(r.error).not.toContain('re_…')
    expect(calls).toHaveLength(0)
  })
})

describe('a report with "…", "€", "à" is sent with its text whole', () => {
  it('🔴 every request header is a ByteString; subject, sender, bodies arrive in the JSON body as written', async () => {
    const r = await sendEmail(REPORT)
    expect(r).toMatchObject({ ok: true, provider: 'resend', messageId: 'msg-1' })
    expect(calls).toHaveLength(1)
    const [{ headers, body }] = calls
    expect([...headers.keys()].sort()).toEqual(['authorization', 'content-type'])
    expect(headers.get('authorization')).toBe('Bearer re_Test1234567890abcdef')
    expect(body).toMatchObject({ subject: REPORT.subject, from: REPORT.from, html: REPORT.html, text: REPORT.text, to: REPORT.to })
  })

  it('the message’s own headers are RFC 2047 encoded (ASCII on the wire) and decode back to the same text', async () => {
    const value = 'Rapporto … €12,50 — già'
    await sendEmail({ ...REPORT, headers: { 'X-Nexus-Report': value, 'List-Unsubscribe': '<https://example.com/u?t=1>' } })
    const sent = calls[0].body.headers as Record<string, string>
    expect(sent['X-Nexus-Report']).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=( =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=)*$/)
    expect(decode(sent['X-Nexus-Report'])).toBe(value)
    // An ASCII header (the one-click unsubscribe) is untouched.
    expect(sent['List-Unsubscribe']).toBe('<https://example.com/u?t=1>')
  })
})

describe('mailHeaderValue', () => {
  it.each(['…', '€', 'à', 'Già pronto … costa €5', 'Claude ads · Xavia Racing — 3 ran'])('%s → ASCII, decodes back whole', (value) => {
    const out = mailHeaderValue(value)
    expect(out).toMatch(/^[\x20-\x7e]+$/)
    expect(decode(out)).toBe(value)
  })

  it('a long value is split into words of at most 75 characters, never inside a character', () => {
    const value = 'àèìòù€…'.repeat(20)
    const out = mailHeaderValue(value)
    const words = out.split(' ')
    expect(words.length).toBeGreaterThan(1)
    for (const w of words) {
      expect(w.length).toBeLessThanOrEqual(75)
      // Each word alone is whole UTF-8: a split character would decode to U+FFFD.
      expect(decode(w)).not.toContain('�')
    }
    expect(decode(out)).toBe(value)
  })

  it('ASCII stays as it is; a line break (which would start a new header) becomes one space', () => {
    expect(mailHeaderValue('<mailto:u@example.com>, <https://example.com/u>')).toBe('<mailto:u@example.com>, <https://example.com/u>')
    expect(mailHeaderValue('one\r\n  two\nthree')).toBe('one two three')
    expect(decode(mailHeaderValue('già\r\nfatto'))).toBe('già fatto')
  })
})

describe('header names', () => {
  it('a name no header can have refuses the send, naming it, and fetch is never called', async () => {
    const r = await sendEmail({ ...REPORT, headers: { 'X-Bad:Name': 'x' } })
    expect(r).toMatchObject({ ok: false, provider: 'resend', dryRun: false })
    expect(r.error).toContain('"X-Bad:Name"')
    expect(calls).toHaveLength(0)
    expect(__test.isHeaderName('List-Unsubscribe-Post')).toBe(true)
    expect(__test.isHeaderName('Prezzo€')).toBe(false)
  })
})

describe('answers to buyers (Messages)', () => {
  it('a plain-text mail: no html part, the reply address and the key that sends it only once', async () => {
    const sent = await sendEmail({ to: 'm@marketplace.example.test', from: 'answers@example.test', replyTo: 'in@example.test', subject: 'Re: Domanda', text: 'Buongiorno', idempotencyKey: 'buyer-message-1' })
    expect(sent).toMatchObject({ ok: true, dryRun: false })
    expect(calls[0].body).toEqual({ from: 'answers@example.test', to: ['m@marketplace.example.test'], reply_to: 'in@example.test', subject: 'Re: Domanda', text: 'Buongiorno' })
    expect(calls[0].headers.get('Idempotency-Key')).toBe('buyer-message-1')
  })

  it('no text at all is refused before the call', async () => {
    expect(await sendEmail({ to: 'm@example.test', subject: 'x' })).toMatchObject({ ok: false, error: 'the e-mail has no text' })
    expect(calls).toHaveLength(0)
  })

  it('no answer and a server error say so (it may have gone out); a refusal does not', async () => {
    globalThis.fetch = (async () => { throw new Error('socket hang up') }) as typeof fetch
    expect(await sendEmail({ to: 'm@example.test', subject: 'x', text: 'x' })).toMatchObject({ ok: false, noAnswer: true })
    globalThis.fetch = (async () => new Response('{}', { status: 502 })) as typeof fetch
    expect(await sendEmail({ to: 'm@example.test', subject: 'x', text: 'x' })).toMatchObject({ ok: false, noAnswer: true })
    globalThis.fetch = (async () => new Response(JSON.stringify({ message: 'invalid from' }), { status: 422 })) as typeof fetch
    const refused = await sendEmail({ to: 'm@example.test', subject: 'x', text: 'x' })
    expect(refused).toMatchObject({ ok: false, error: 'invalid from' })
    expect(refused.noAnswer).toBeUndefined()
  })
})

describe('why a mail did not go, in words for the person who pressed', () => {
  const no = (error: string, more: object = {}) => ({ ok: false, provider: 'resend' as const, dryRun: false, error, ...more })
  it('🔴 a sender the service does not know: it names the domain, not the address that was typed', async () => {
    delete process.env.NEXUS_EMAIL_FROM
    const words = await mailRefusedWords(no('The shop.example domain is not verified. Please, add and verify your domain'), '"Shop" <hello@shop.example>')
    expect(words).toBe('The mail service does not send for “shop.example” yet. This domain must be set up at the mail service first. No mail went out.')
  })
  it('without a sender of its own it names the one of the server', async () => {
    process.env.NEXUS_EMAIL_FROM = 'House <ship@house.example>'
    expect(await mailRefusedWords(no('You can only send testing emails. To send to others, please verify a domain'))).toContain('“house.example”')
    // A business with a mailbox elsewhere goes out from the server's address: that is the domain to set up.
    expect(await mailRefusedWords(no('The house.example domain is not verified'), '"Shop" <hello@free.example>')).toContain('“house.example”')
  })
  it('🔴 a key it does not take, no answer, and anything else: three different words, never those of the service', async () => {
    expect(await mailRefusedWords(no('API key is invalid'))).toContain('did not take our key')
    expect(await mailRefusedWords(no('fetch failed', { noAnswer: true }))).toContain('may have arrived')
    expect(await mailRefusedWords(no('Invalid `to` field'))).toBe('The mail service did not take the mail. Look at the address, then try again.')
  })
})

describe('who a mail comes from: one address the mail service knows, the business in front of it', () => {
  beforeEach(() => { process.env.NEXUS_EMAIL_FROM = 'Nexus <mail@house.example>'; delete process.env.NEXUS_EMAIL_DOMAINS })

  it('🔴 a business with a mailbox at a free provider: its name, our address, and the answer goes to its own one', async () => {
    expect(await sendsAs('"Moss & Co." <moss@free.example>')).toEqual({ from: '"Moss & Co." <mail@house.example>', replyTo: 'moss@free.example' })
    await sendEmail({ to: 'a@buyer.example', subject: 's', text: 't', from: '"Moss & Co." <moss@free.example>' })
    expect([calls[0].body.from, calls[0].body.reply_to]).toEqual(['"Moss & Co." <mail@house.example>', 'moss@free.example'])
  })
  it('an answer address that was chosen stays; a domain the service knows keeps its own sender', async () => {
    expect(await sendsAs('Moss <moss@free.example>', 'desk@moss.example')).toEqual({ from: '"Moss" <mail@house.example>', replyTo: 'desk@moss.example' })
    process.env.NEXUS_EMAIL_DOMAINS = 'other.example, moss.example'
    expect(await sendsAs('Moss <hello@moss.example>')).toEqual({ from: 'Moss <hello@moss.example>' })
    expect(await sendsAs('Moss <hello@house.example>')).toEqual({ from: 'Moss <hello@house.example>' })
    expect(await sendsAs()).toEqual({ from: 'Nexus <mail@house.example>' })
    process.env.NEXUS_EMAIL_FROM = 'mail@house.example'
    expect(await sendsAs()).toEqual({ from: 'Nexus <mail@house.example>' })
    expect((await sendsAs('"Moss" <moss@free.example>')).from).toBe('"Moss" <mail@house.example>')
    expect(await sendsAs('moss@free.example')).toEqual({ from: '"Nexus" <mail@house.example>', replyTo: 'moss@free.example' })
  })
  it('without an address of the server the wish stands, and a mail without any sender does not go', async () => {
    delete process.env.NEXUS_EMAIL_FROM
    expect(await sendsAs('Moss <moss@free.example>')).toEqual({ from: 'Moss <moss@free.example>' })
    const none = await sendEmail({ to: 'a@buyer.example', subject: 's', text: 't' })
    expect([none.ok, await mailRefusedWords(none), calls.length]).toEqual([false, expect.stringContaining('no sender address'), 0])
  })
  it('🔴 no mail ever goes to the example addresses of the first version: that domain belongs to a stranger', async () => {
    expect((await sendEmail({ to: 'support@xavia.it', subject: 's', text: 't' })).ok).toBe(false)
    await sendEmail({ to: ['Ops <ops@Shop.xavia.it>', 'own@house.example'], subject: 's', text: 't' })
    expect(calls.map((c) => c.body.to)).toEqual([['own@house.example']])
    expect([isStandInAddress('a@notxavia.it'), isStandInAddress('a@xavia.it.example')]).toEqual([false, false])
  })
})

describe('may a mail leave at all', () => {
  it('🔴 the switch alone is not enough: with a stand-in for a key no page promises a mail', async () => {
    expect([await mailsLeave(), await mailsHeldWords()]).toEqual([true, null])
    for (const key of ['re_…', '', 're_1', undefined]) {
      if (key === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = key
      expect([await mailsLeave(), await mailsHeldWords()]).toEqual([false, 'No mail can leave yet. An owner sets it up in Settings › Mail.'])
    }
    process.env.NEXUS_ENABLE_OUTBOUND_EMAILS = 'false'
    expect(await mailsHeldWords()).toBe('Sending mails is switched off on this server.')
  })
  it('🔴 a mail to a buyer goes by itself only with a switch of its own', async () => {
    const was = process.env.NEXUS_ENABLE_AUTO_BUYER_MAILS
    delete process.env.NEXUS_ENABLE_AUTO_BUYER_MAILS
    expect(await autoBuyerMailsOn()).toBe(false)
    for (const [value, on] of [['1', true], ['true', true], ['0', false], ['', false], ['false', false]] as const) { process.env.NEXUS_ENABLE_AUTO_BUYER_MAILS = value; expect(await autoBuyerMailsOn()).toBe(on) }
    if (was === undefined) delete process.env.NEXUS_ENABLE_AUTO_BUYER_MAILS; else process.env.NEXUS_ENABLE_AUTO_BUYER_MAILS = was
  })
})
