import { lookup as systemLookup, type LookupAddress } from 'node:dns'
import { BlockList, connect as tcpConnect, isIP, type Socket } from 'node:net'
import { connect as tlsConnect, type TLSSocket } from 'node:tls'
import type { MailboxServer, SmtpPhase } from '@nexus/factory-domain/email/mailbox'

/**
 * A small SMTP client (RFC 5321, 3207, 4954) with no npm package: one connection, one sign-in, at most one mail, then QUIT. The
 * mailbox adapter (mailbox.ts) runs it inside a gateway call.
 *
 *   safe     port 465: TLS from the first byte; port 587: STARTTLS, and nothing but EHLO is said before it. The server's
 *            certificate must be good for its name, always. What came in before the encryption is thrown away as an attack.
 *   outside  the server's name is looked up here, and a private, loopback or link-local address is never called: a person types the
 *            name of "another" mail service, and must not reach a machine beside this one with it.
 *   secret   the key is said only in AUTH, after TLS, and is in no error, not even in its base64 form.
 *   once     a mail that was given whole and got no answer may have gone: SmtpError phase `given`, never tried again by itself.
 */

export type SmtpStep = SmtpPhase | 'connect' | 'secure' | 'given'

export class SmtpError extends Error {
  override name = 'SmtpError'
  constructor(
    readonly step: SmtpStep,
    message: string,
    /** The server's answer, when it gave one. */
    readonly answer: { readonly code: number; readonly enhanced: string | null; readonly text: string } | null = null,
    /** The network's word (`ECONNREFUSED`, `ENOTFOUND`, `TIMEOUT`, a certificate's), when it did not. */
    readonly network: string | null = null,
  ) {
    super(message)
  }
}

export interface SmtpLogin {
  readonly user: string
  readonly password: string
}

export interface SmtpMail {
  readonly from: string
  readonly recipients: readonly string[]
  /** The whole message, CRLF lines. */
  readonly raw: string
}

/** A mail service's server: where it takes mail (MailboxServer), or where a mailbox is read (imap.ts). */
export interface MailServer {
  readonly host: string
  readonly port: number
}

/** How the client reaches a server. Tests give their own (a made-up server on this machine). */
export interface SmtpRoad {
  /** A connection to the server: encrypted already when `secure`. */
  open(server: MailServer, secure: boolean, signal: AbortSignal): Promise<Socket>
  /** The same connection, encrypted (after STARTTLS). */
  secure(socket: Socket, server: MailServer, signal: AbortSignal): Promise<Socket>
}

const OUR_SIDE = new BlockList()
for (const [net, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) OUR_SIDE.addSubnet(net, prefix, 'ipv4')
for (const [net, prefix] of [['::', 128], ['::1', 128], ['64:ff9b:1::', 48], ['2001::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) OUR_SIDE.addSubnet(net, prefix, 'ipv6')

/** The IPv4 address that stands inside an IPv6 one (64:ff9b::/96 of a NAT64 network, 2002::/16 of 6to4), or null: it is judged as that one. */
function insideOf(address: string): string | null {
  const dotted = address.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_all, a, b, c, d) => `${((Number(a) << 8) | Number(b)).toString(16)}:${((Number(c) << 8) | Number(d)).toString(16)}`)
  const [head = '', tail] = dotted.split('::')
  const parts = (text: string | undefined) => (text ? text.split(':').map((part) => parseInt(part, 16)) : [])
  const [first, last] = [parts(head), parts(tail)]
  const all = tail === undefined ? first : [...first, ...Array<number>(Math.max(0, 8 - first.length - last.length)).fill(0), ...last]
  const v4 = (high: number, low: number) => [high >> 8, high & 255, low >> 8, low & 255].join('.')
  if (all[0] === 0x2002) return v4(all[1]!, all[2]!)
  return all[0] === 0x64 && all[1] === 0xff9b && all.slice(2, 6).every((part) => part === 0) ? v4(all[6]!, all[7]!) : null
}

/** Is an address outside (on the internet), never this machine or one beside it? */
export function isOutsideAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 4) return !OUR_SIDE.check(address, 'ipv4')
  if (family !== 6) return false
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)
  if (mapped) return !OUR_SIDE.check(mapped[1]!, 'ipv4')
  if (/^::ffff:/i.test(address)) return false
  const inside = insideOf(address)
  return inside ? !OUR_SIDE.check(inside, 'ipv4') : !OUR_SIDE.check(address, 'ipv6')
}


/** The system's lookup, without the addresses on our side; none left: ENOTFOUND (the caller is not told that a private one exists). */
export function outsideLookup(lookup: typeof systemLookup = systemLookup): typeof systemLookup {
  return ((host: string, options: object, done: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void) => {
    lookup(host, { ...options, all: true }, (error, found) => {
      if (error) return done(error, [])
      const outside = (found as LookupAddress[]).filter((entry) => isOutsideAddress(entry.address))
      if (outside.length === 0) return done(Object.assign(new Error('no public address'), { code: 'ENOTFOUND' }), [])
      if ((options as { all?: boolean }).all === true) return done(null, outside)
      return done(null, outside[0]!.address, outside[0]!.family)
    })
  }) as typeof systemLookup
}

const CONNECT_MS = 12_000

/** Waits for a new socket's `event`; its error, an abort or the wait's end destroys it. */
function opened<S extends Socket>(socket: S, event: 'connect' | 'secureConnect', signal: AbortSignal): Promise<S> {
  return new Promise((resolve, reject) => {
    const end = (error: Error | null) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', aborted)
      socket.removeListener('error', end)
      socket.removeListener(event, ready)
      if (!error) return resolve(socket)
      socket.on('error', () => undefined)
      socket.destroy()
      reject(error)
    }
    const ready = () => end(null)
    const aborted = () => end(Object.assign(new Error('the wait ended'), { code: 'TIMEOUT' }))
    const timer = setTimeout(aborted, CONNECT_MS)
    socket.once('error', end)
    socket.once(event, ready)
    if (signal.aborted) aborted()
    else signal.addEventListener('abort', aborted)
  })
}

/** The real road: DNS without our side, TLS 1.2 or newer, the certificate good for the server's name. `ca`: tests only. */
export function internetRoad(options: { readonly lookup?: typeof systemLookup; readonly ca?: string } = {}): SmtpRoad {
  const lookup = outsideLookup(options.lookup)
  const tls = (server: MailServer) => ({ servername: server.host, minVersion: 'TLSv1.2' as const, rejectUnauthorized: true, ...(options.ca ? { ca: options.ca } : {}) })
  return {
    open: (server, secure, signal) =>
      secure
        ? opened<TLSSocket>(tlsConnect({ host: server.host, port: server.port, lookup, ...tls(server) }), 'secureConnect', signal)
        : opened(tcpConnect({ host: server.host, port: server.port, lookup }), 'connect', signal),
    secure: (socket, server, signal) => opened<TLSSocket>(tlsConnect({ socket, ...tls(server) }), 'secureConnect', signal),
  }
}

interface Reply {
  readonly code: number
  readonly enhanced: string | null
  readonly text: string
  readonly lines: readonly string[]
}

const MAX_ANSWER = 64 * 1024

/** The talk on one socket: a line out, a whole answer in. */
class Talk {
  #socket: Socket
  #read = ''
  #waiting: { resolve: (reply: Reply) => void; reject: (error: Error) => void } | null = null
  #ended: Error | null = null
  readonly #signal: AbortSignal

  constructor(socket: Socket, signal: AbortSignal) {
    this.#socket = socket
    this.#signal = signal
    this.#listen()
    signal.addEventListener('abort', this.#aborted)
  }

  #aborted = () => this.#end(Object.assign(new Error('the wait ended'), { code: 'TIMEOUT' }))
  #onData = (data: Buffer) => {
    this.#read += data.toString('latin1')
    if (this.#read.length > MAX_ANSWER) return this.#end(new Error('an answer longer than any mail server gives'))
    this.#give()
  }
  #onError = (error: Error) => this.#end(error)
  #onClose = () => this.#end(Object.assign(new Error('the mail service hung up'), { code: 'ECONNRESET' }))

  #listen() {
    this.#socket.on('data', this.#onData)
    this.#socket.on('error', this.#onError)
    this.#socket.on('close', this.#onClose)
  }

  #end(error: Error) {
    this.#ended ??= error
    this.#waiting?.reject(this.#ended)
    this.#waiting = null
    this.#socket.destroy()
  }

  #give() {
    if (!this.#waiting) return
    // An answer ends with the line that has a blank after its code (`250 …`); the lines before have a hyphen (`250-…`).
    const done = /(?:^|\r?\n)(\d{3})(?: [^\r\n]*)?\r?\n/.exec(this.#read)
    if (!done) return
    const whole = this.#read.slice(0, done.index + done[0].length)
    this.#read = this.#read.slice(whole.length)
    const lines = whole.split(/\r?\n/).filter((line) => line !== '').map((line) => line.slice(4))
    const text = lines.join(' ').replace(/[^\x20-\x7e]+/g, ' ').trim()
    const waiting = this.#waiting
    this.#waiting = null
    waiting.resolve({ code: Number(done[1]), enhanced: /^(\d\.\d{1,3}\.\d{1,3})\b/.exec(text)?.[1] ?? null, text, lines })
  }

  answer(): Promise<Reply> {
    if (this.#ended) return Promise.reject(this.#ended)
    return new Promise((resolve, reject) => {
      this.#waiting = { resolve, reject }
      this.#give()
    })
  }

  say(text: string): Promise<Reply> {
    if (this.#ended) return Promise.reject(this.#ended)
    this.#socket.write(text)
    return this.answer()
  }

  /** The socket for STARTTLS: nobody listens on it any more, and nothing may be left unread. */
  handOver(): Socket {
    if (this.#read !== '') throw new Error('something was said before the encryption')
    this.#signal.removeEventListener('abort', this.#aborted)
    this.#socket.removeListener('data', this.#onData)
    this.#socket.removeListener('error', this.#onError)
    this.#socket.removeListener('close', this.#onClose)
    return this.#socket
  }

  /** Good-bye without waiting for the answer: what was sent is sent. */
  leave() {
    if (!this.#ended) this.#socket.write('QUIT\r\n')
  }

  close() {
    this.#signal.removeEventListener('abort', this.#aborted)
    this.#ended ??= new Error('closed')
    this.#socket.destroySoon()
  }
}

/** Ends the greeting name: we have no public name to give, so this machine's own address form (RFC 5321 §4.1.3). */
const EHLO = 'EHLO [127.0.0.1]\r\n'
const abilities = (reply: Reply): string[] => reply.lines.slice(1).map((line) => line.trim().toUpperCase())
const base64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64')
/** An address as MAIL FROM and RCPT TO name it; rules.ts isAddress let nothing else through, and this holds it once more. */
function pathOf(address: string): string {
  if (/[\s<>\u0000-\u001f\u007f]/.test(address)) throw new SmtpError('address', 'not an address')
  return `<${address}>`
}
/** The message as DATA carries it: CRLF lines, a leading dot doubled, the dot that ends it. */
export function dataOf(raw: string): string {
  const lines = raw.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..')
  return `${lines.endsWith('\r\n') ? lines : `${lines}\r\n`}.\r\n`
}

export interface SmtpVisit {
  readonly server: MailboxServer
  readonly login: SmtpLogin
  /** Null: sign in and leave (a check: nothing is sent). */
  readonly mail: SmtpMail | null
  readonly signal: AbortSignal
  readonly road: SmtpRoad
}

/** Signs in and, with a mail, sends it. The server's last answer to it (`250 2.0.0 OK …`), or null for a check. */
export async function visitMailServer(visit: SmtpVisit): Promise<{ readonly code: number; readonly text: string } | null> {
  const { server, login, mail, signal, road } = visit
  const hidden = [login.password, base64(login.password), base64(`\u0000${login.user}\u0000${login.password}`)]
  const clean = (text: string): string => hidden.reduce((out, secret) => out.split(secret).join('[redacted]'), text).slice(0, 300)
  let step: SmtpStep = 'connect'
  let talk: Talk | null = null

  const refused = (reply: Reply): SmtpError => new SmtpError(step, `${reply.code} ${clean(reply.text)}`.trim(), { code: reply.code, enhanced: reply.enhanced, text: clean(reply.text) })
  const need = (reply: Reply, ...codes: number[]): Reply => {
    if (!codes.includes(reply.code)) throw refused(reply)
    return reply
  }

  try {
    talk = new Talk(await road.open(server, server.port === 465, signal), signal)
    step = 'greeting'
    need(await talk.answer(), 220)
    let able = abilities(need(await talk.say(EHLO), 250))
    if (server.port === 587) {
      step = 'secure'
      if (!able.includes('STARTTLS')) throw new SmtpError('secure', 'the mail service offers no encryption')
      need(await talk.say('STARTTLS\r\n'), 220)
      talk = new Talk(await road.secure(talk.handOver(), server, signal), signal)
      step = 'greeting'
      able = abilities(need(await talk.say(EHLO), 250))
    }

    step = 'sign_in'
    const ways = able.filter((line) => line.startsWith('AUTH')).flatMap((line) => line.split(/[\s=]+/).slice(1))
    if (ways.includes('PLAIN')) need(await talk.say(`AUTH PLAIN ${hidden[2]}\r\n`), 235)
    else if (ways.includes('LOGIN')) {
      need(await talk.say('AUTH LOGIN\r\n'), 334)
      need(await talk.say(`${base64(login.user)}\r\n`), 334)
      need(await talk.say(`${hidden[1]}\r\n`), 235)
    } else throw new SmtpError('sign_in', 'the mail service takes no password from an app', { code: 535, enhanced: '5.7.139', text: 'no AUTH PLAIN or LOGIN' })

    if (!mail) {
      talk.leave()
      return null
    }
    const data = dataOf(mail.raw)
    const most = Number(/^SIZE (\d+)$/.exec(able.find((line) => line.startsWith('SIZE ')) ?? '')?.[1] ?? 0)
    step = 'mail'
    if (most > 0 && Buffer.byteLength(data) > most) throw new SmtpError('mail', 'the mail is bigger than the mail service takes', { code: 552, enhanced: '5.3.4', text: 'too big' })
    need(await talk.say(`MAIL FROM:${pathOf(mail.from)}\r\n`), 250)
    step = 'address'
    // One address that is refused stops the mail: nobody believes that all of them got it.
    for (const recipient of mail.recipients) need(await talk.say(`RCPT TO:${pathOf(recipient)}\r\n`), 250, 251)
    step = 'mail'
    need(await talk.say('DATA\r\n'), 354)
    step = 'given'
    const taken = await talk.say(data)
    step = 'mail'
    need(taken, 250)
    talk.leave()
    return { code: taken.code, text: clean(taken.text) }
  } catch (error) {
    if (error instanceof SmtpError) throw error
    const { code, message } = error as NodeJS.ErrnoException
    throw new SmtpError(step, clean(`${step}: ${code ?? ''} ${message ?? 'failed'}`.replace(/\s+/g, ' ')), null, code ?? 'OTHER')
  } finally {
    talk?.close()
  }
}
