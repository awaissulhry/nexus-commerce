import { execFileSync } from 'node:child_process'
import type { lookup as systemLookup } from 'node:dns'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createTcp, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer as createTls } from 'node:tls'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { MailboxServer } from '@nexus/factory-domain/email/mailbox'
import type { GatewayCall } from '../../platform/gateway/gateway'
import { ProviderError } from '../../platform/gateway/gateway'
import { FakeSes } from '../ses/fake'
import { fakeMailbox, mailboxAdapter, visitMsOf } from './mailbox'
import { dataOf, internetRoad, isOutsideAddress, outsideLookup, SmtpError, visitMailServer, type SmtpVisit } from './smtp'
import { MadeUpMailServer } from './testing'

/** The small mail client and the mailbox adapter against a made-up mail server on this machine. Nothing leaves it. */

let server: MadeUpMailServer
beforeAll(async () => {
  server = await MadeUpMailServer.start()
})
afterAll(() => server.stop())
beforeEach(() => server.reset())

const KEY = 'abcdefghijklmnop'
const RAW = 'Subject: Seed\r\nTo: ada@customer.example\r\n\r\nHello\r\n.a line with a dot\r\n'
const visit = (change: Partial<SmtpVisit> = {}) =>
  visitMailServer({
    server: { host: 'mail.seed-a.example', port: 465 },
    login: { user: 'orders@seed-a.example', password: KEY },
    mail: { from: 'orders@seed-a.example', recipients: ['ada@customer.example', 'bea@customer.example'], raw: RAW },
    signal: AbortSignal.timeout(5_000),
    road: server.road(),
    ...change,
  })
const failed = async (work: Promise<unknown>): Promise<SmtpError> => {
  const error = await work.then(() => null, (reason: unknown) => reason)
  expect(error).toBeInstanceOf(SmtpError)
  return error as SmtpError
}
const everywhereIn = (error: Error) => JSON.stringify({ ...error, message: error.message, stack: error.stack })

describe('one visit', () => {
  it('signs in and gives one mail to all its people, word for word', async () => {
    expect(await visit()).toEqual({ code: 250, text: expect.stringContaining('made-up-queue-id') })
    expect(server.taken).toEqual([{ from: 'orders@seed-a.example', to: ['ada@customer.example', 'bea@customer.example'], raw: RAW }])
    expect(server.secured.opened).toBeGreaterThan(0)
  })

  it('signs in with LOGIN where PLAIN is not offered, and only looks in when there is no mail', async () => {
    server.reset({ offers: ['AUTH=LOGIN'] })
    expect(await visit({ mail: null })).toBeNull()
    expect([server.tries, server.taken.length]).toEqual([1, 0])
  })

  it('says nothing before the encryption on port 587, and nothing at all to a server without it', async () => {
    const at587: MailboxServer = { host: 'mail.seed-a.example', port: 587 }
    const error = await failed(visit({ server: at587 }))
    expect(error.step).toBe('secure')
    // No name, no key (a good-bye of the visit before may still come in).
    expect(server.told.filter((line) => line !== 'QUIT')).toEqual([expect.stringMatching(/^EHLO /)])
    server.reset({ starttls: true })
    await visit({ server: at587 })
    expect(server.told.filter((line) => line !== 'QUIT').slice(0, 3)).toEqual([expect.stringMatching(/^EHLO /), 'STARTTLS', expect.stringMatching(/^EHLO /)])
    expect([server.secured.upgraded, server.taken.length]).toEqual([1, 1])
  })

  it('gives the key to nobody: not in an error, not even as it is sent', async () => {
    server.reset({ password: 'another-key-of-somebody', signInRefusal: `535 5.7.8 no: ${KEY} ${Buffer.from(`\u0000orders@seed-a.example\u0000${KEY}`).toString('base64')}` })
    const error = await failed(visit())
    expect(error).toMatchObject({ step: 'sign_in', answer: { code: 535, enhanced: '5.7.8' } })
    expect(everywhereIn(error)).not.toContain(KEY)
    expect(everywhereIn(error)).not.toContain(Buffer.from(KEY).toString('base64').slice(0, 12))
    expect(everywhereIn(error)).not.toContain(Buffer.from(`\u0000orders@seed-a.example\u0000${KEY}`).toString('base64'))
  })

  it('stops the whole mail when one address is refused', async () => {
    server.reset({ refuse: { 'bea@customer.example': '550 5.1.1 The account does not exist.' } })
    expect(await failed(visit())).toMatchObject({ step: 'address', answer: { code: 550, enhanced: '5.1.1' } })
    expect(server.taken).toEqual([])
  })

  it('knows that a mail given whole may have gone when no answer comes', async () => {
    server.reset({ afterMail: null })
    expect(await failed(visit({ signal: AbortSignal.timeout(300) }))).toMatchObject({ step: 'given', network: 'TIMEOUT', answer: null })
  })

  it('refuses an address that is more than an address, and a mail bigger than the server takes', async () => {
    expect((await failed(visit({ mail: { from: 'orders@seed-a.example', recipients: ['a@b.example>\r\nRCPT TO:<c@d.example'], raw: RAW } }))).step).toBe('address')
    server.reset({ offers: ['SIZE 20', 'AUTH PLAIN'] })
    expect(await failed(visit())).toMatchObject({ step: 'mail', answer: { code: 552 } })
    expect(server.taken).toEqual([])
    expect(dataOf('a\n..b\n.c')).toBe('a\r\n...b\r\n..c\r\n.\r\n')
  })
})

describe('the road outside', () => {
  it('never leads to this machine or one beside it', async () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.17.0.2', '192.168.1.10', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::5', 'fe80::1', '::ffff:10.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', '64:ff9b::10.0.0.1', '64:ff9b::7f00:1', '2002:a00:1::', '2002:c0a8:10a::1', '2001:0:4136:e378::1', 'postgres', '']) expect(isOutsideAddress(address), address).toBe(false)
    for (const address of ['203.0.113.7', '142.250.110.108', '2a00:1450:4001:801::200e', '::ffff:142.250.110.108', '64:ff9b::8efa:6e6c', '64:ff9b::142.250.110.108', '2001:db8:1::1']) expect(isOutsideAddress(address), address).toBe(true)
    const names = ((_host: string, _options: object, done: (error: null, found: { address: string; family: number }[]) => void) => done(null, [{ address: '10.0.0.5', family: 4 }, { address: '142.250.110.108', family: 4 }])) as unknown as typeof systemLookup
    const ask = (lookup: typeof systemLookup, options: object) => new Promise((resolve) => outsideLookup(lookup)('mail.seed-a.example', options as never, (error: unknown, address: unknown) => resolve(error ? (error as { code: string }).code : address)))
    expect(await ask(names, { all: true })).toEqual([{ address: '142.250.110.108', family: 4 }])
    expect(await ask(names, {})).toBe('142.250.110.108')
    const inside = ((_host: string, _options: object, done: (error: null, found: unknown[]) => void) => done(null, [{ address: '172.18.0.3', family: 4 }])) as unknown as typeof systemLookup
    expect(await ask(inside, { all: true })).toBe('ENOTFOUND')
    expect(await failed(visit({ road: internetRoad({ lookup: inside }) }))).toMatchObject({ step: 'connect', network: 'ENOTFOUND' })
  })

  it('refuses a server whose certificate is not good for its name', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'factory-smtp-'))
    try {
      execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=mail.seed-a.example', '-addext', 'subjectAltName=DNS:mail.seed-a.example', '-keyout', join(dir, 'k'), '-out', join(dir, 'c')], { stdio: 'ignore' })
      const cert = readFileSync(join(dir, 'c'), 'utf8')
      const secure = createTls({ key: readFileSync(join(dir, 'k')), cert }, (socket) => socket.on('error', () => undefined).end('421 4.3.0 busy\r\n'))
      await new Promise<void>((resolve) => secure.listen(0, '127.0.0.1', resolve))
      const { port } = secure.address() as AddressInfo
      // The road's own lookup lets no loopback through, so this test leads to it by a plain connection under the same TLS rules.
      const open = async (host: string, ca?: string) => {
        const plain = createTcp()
        const { connect } = await import('node:net')
        const socket = connect({ host: '127.0.0.1', port })
        plain.unref()
        return internetRoad(ca ? { ca } : {}).secure(socket, { host, port: 465 }, AbortSignal.timeout(4_000)).then((made) => (made.destroy(), 'good'), (error: { code?: string }) => error.code ?? 'refused')
      }
      expect(await open('mail.seed-a.example')).toMatch(/SELF_SIGNED|UNABLE_TO_VERIFY/)
      expect(await open('other.example', cert)).toBe('ERR_TLS_CERT_ALTNAME_INVALID')
      expect(await open('mail.seed-a.example', cert)).toBe('good')
      await new Promise<void>((resolve) => secure.close(() => resolve()))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the adapter', () => {
  const call = (mode: 'LIVE' | 'SANDBOX' | 'FAKE', credentials: unknown = { password: KEY }) => {
    const answers: unknown[] = []
    const made: GatewayCall = {
      account: { id: 'a', tenantId: 't', companyId: null, provider: 'MAILBOX', mode, settings: { way: 'SMTP', service: 'OTHER', address: 'orders@seed-a.example', host: 'mail.seed-a.example', port: 465 } },
      attempt: 1,
      signal: new AbortController().signal,
      idempotencyKey: null,
      credentials: async <T,>() => credentials as T | null,
      answer: (details) => void answers.push(details),
    }
    return { made, answers }
  }
  const mail = { outboundId: '0191e0f3-0000-7000-8000-000000000001', templateKey: 'thread.message', from: 'orders@seed-a.example', to: ['ada@customer.example'], cc: [], bcc: ['bea@customer.example'], raw: RAW }
  const said = async (work: Promise<unknown>): Promise<ProviderError> => work.then(() => Promise.reject(new Error('it went')), (error: ProviderError) => error)
  const adapter = () => mailboxAdapter({ road: server.road(), visitMs: 2_000 })

  it('sends with the kept key and says what the service said as a code', async () => {
    const { made, answers } = call('LIVE')
    expect(await adapter().send(made, mail)).toEqual({ sesMessageId: `smtp-${mail.outboundId}` })
    expect(server.taken[0]!.to).toEqual(['ada@customer.example', 'bea@customer.example'])
    expect(JSON.stringify(answers)).not.toContain(KEY)
    server.reset({ password: null })
    expect(await said(adapter().send(call('LIVE').made, mail))).toMatchObject({ problem: 'WRONG_PASSWORD', retryable: false, answered: true })
    server.reset({ afterMail: '550-5.4.5 Daily user sending limit exceeded.\r\n550 5.4.5 made-up - msmtp' })
    expect(await said(adapter().send(call('LIVE').made, mail))).toMatchObject({ problem: 'DAILY_LIMIT', retryable: false, answered: true })
    server.reset({ afterMail: '421 4.7.0 Try again later' })
    expect(await said(adapter().send(call('LIVE').made, mail))).toMatchObject({ problem: 'TOO_FAST', retryable: true })
    server.reset({ afterMail: null })
    expect(await said(mailboxAdapter({ road: server.road(), visitMs: 200 }).send(call('LIVE').made, mail))).toMatchObject({ problem: 'NOT_SURE', retryable: false })
    expect(await said(adapter().send(call('LIVE', null).made, mail))).toMatchObject({ problem: 'WRONG_PASSWORD' })
  })

  it('tries a key that is not kept yet, at the server it names', async () => {
    await adapter().check(call('LIVE', null).made, { address: 'orders@seed-a.example', host: 'mail.seed-a.example', port: 465, password: KEY })
    expect([server.tries, server.taken.length]).toEqual([1, 0])
    // Another mailbox that does not answer is no mark against the one that is connected (the circuit of its account counts only its own).
    const silent = mailboxAdapter({ road: { ...server.road(), open: async () => Promise.reject(Object.assign(new Error('made up'), { code: 'ECONNREFUSED' })) } as never })
    expect(await said(silent.check(call('LIVE', null).made, { address: 'orders@seed-a.example', host: 'mail.seed-a.example', port: 465, password: KEY }))).toMatchObject({ answered: true })
    expect(await said(silent.check(call('LIVE').made))).toMatchObject({ answered: false })
  })

  it('writes to nobody but the mailbox itself from a test server', async () => {
    expect(await said(adapter().send(call('SANDBOX').made, mail))).toMatchObject({ problem: 'MAIL_REFUSED' })
    expect(server.tries).toBe(0)
    await adapter().send(call('SANDBOX').made, { ...mail, to: ['orders@seed-a.example'], bcc: [] })
    expect(server.taken).toHaveLength(1)
  })

  it('keeps a FAKE mailbox inside: good keys and wrong ones can be tried, nothing leaves', async () => {
    const ses = new FakeSes()
    const fake = fakeMailbox(ses)
    await fake.send(call('FAKE').made, mail)
    expect(ses.last('ada@customer.example')?.outboundId).toBe(mail.outboundId)
    expect(await said(fake.check(call('FAKE', { password: 'Summer2026!' }).made))).toMatchObject({ problem: 'WRONG_PASSWORD' })
    expect(await said(adapter().send(call('FAKE').made, mail))).toMatchObject({ problem: 'OTHER' })
    expect(server.tries).toBe(0)
  })

  it('gives a mail with files more time, never more than its claim holds', () => {
    expect([visitMsOf(0), visitMsOf(1_000_000), visitMsOf(14_000_000)]).toEqual([22_000, 32_000, 100_000])
  })
})
