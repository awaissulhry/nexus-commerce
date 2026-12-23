import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import type { SmtpRoad } from './smtp'

/**
 * A made-up mail server for tests: SMTP on this machine's loopback, without encryption (the road below stands in for TLS: the
 * client's own rules about it are tested in smtp.vitest.test.ts). It takes one user and password, keeps every mail it is given, and
 * can be told how to answer. Nothing leaves this machine.
 */

export interface TakenMail {
  readonly from: string
  readonly to: readonly string[]
  readonly raw: string
}

export interface MailServerRules {
  /** The key it lets in; null: it lets nobody in. */
  password: string | null
  /** What it answers a wrong key (default: Google's words). */
  signInRefusal: string
  /** An answer to one recipient instead of 250 (by address). */
  refuse: Record<string, string>
  /** The answer after the whole mail; null: none ever comes. */
  afterMail: string | null
  /** The sign-in ways and the size it offers. */
  offers: readonly string[]
  /** 587: does it offer encryption? */
  starttls: boolean
  /** The ports closed on the way to it (an internet provider's doing). */
  closed: readonly number[]
}

const RULES: MailServerRules = {
  password: 'abcdefghijklmnop',
  signInRefusal: '535-5.7.8 Username and Password not accepted. For more information, go to\r\n535 5.7.8  https://support.example.com/mail/?p=BadCredentials made-up - msmtp',
  refuse: {},
  afterMail: '250 2.0.0 OK  1766400000 made-up-queue-id - msmtp',
  offers: ['SIZE 35882577', '8BITMIME', 'AUTH LOGIN PLAIN XOAUTH2', 'ENHANCEDSTATUSCODES'],
  starttls: false,
  closed: [],
}

export class MadeUpMailServer {
  readonly taken: TakenMail[] = []
  /** Every line it was told, the keys in it as they came (a test looks where a key may and may not be). */
  readonly told: string[] = []
  /** How often somebody signed in or tried. */
  tries = 0
  rules: MailServerRules = { ...RULES }
  readonly #server: Server
  readonly #open = new Set<Socket>()

  constructor() {
    this.#server = createServer((socket) => this.#talk(socket))
  }

  static async start(): Promise<MadeUpMailServer> {
    const made = new MadeUpMailServer()
    await new Promise<void>((resolve) => made.#server.listen(0, '127.0.0.1', resolve))
    return made
  }

  reset(rules: Partial<MailServerRules> = {}): void {
    this.taken.length = 0
    this.told.length = 0
    this.tries = 0
    this.rules = { ...RULES, ...rules }
  }

  async stop(): Promise<void> {
    for (const socket of this.#open) socket.destroy()
    await new Promise<void>((resolve) => this.#server.close(() => resolve()))
  }

  /** The way to it, whatever server's name the client was given. `secured` counts how often the connection was encrypted. */
  readonly secured = { opened: 0, upgraded: 0 }
  road(): SmtpRoad {
    const port = (this.#server.address() as AddressInfo).port
    return {
      open: (asked, secure, signal) =>
        new Promise((resolve, reject) => {
          if (this.rules.closed.includes(asked.port)) return reject(Object.assign(new Error('nobody answers'), { code: 'ECONNREFUSED' }))
          if (secure) this.secured.opened++
          const socket = connect({ host: '127.0.0.1', port })
          socket.once('connect', () => resolve(socket))
          socket.once('error', reject)
          if (signal.aborted) reject(new Error('aborted'))
        }),
      secure: async (socket) => {
        this.secured.upgraded++
        return socket
      },
    }
  }

  #talk(socket: Socket): void {
    this.#open.add(socket)
    socket.on('close', () => this.#open.delete(socket))
    socket.on('error', () => undefined)
    const say = (line: string) => socket.write(`${line}\r\n`)
    let read = ''
    let signedIn = false
    let login: 'user' | 'password' | null = null
    let user = ''
    let from = ''
    let to: string[] = []
    let data = false
    const enter = (name: string, password: string) => {
      this.tries++
      signedIn = this.rules.password !== null && password === this.rules.password && name !== ''
      say(signedIn ? '235 2.7.0 Accepted' : this.rules.signInRefusal)
    }
    const line = (text: string) => {
      this.told.push(text)
      if (login === 'user') {
        user = Buffer.from(text, 'base64').toString()
        login = 'password'
        return say('334 UGFzc3dvcmQ6')
      }
      if (login === 'password') {
        login = null
        return enter(user, Buffer.from(text, 'base64').toString())
      }
      const word = text.toUpperCase()
      if (word.startsWith('EHLO ')) return say(['mx.made-up.example at your service', ...(this.rules.starttls ? ['STARTTLS'] : []), ...this.rules.offers].map((entry, index, all) => `250${index === all.length - 1 ? ' ' : '-'}${entry}`).join('\r\n'))
      if (word === 'STARTTLS') return say('220 2.0.0 Ready to start TLS')
      if (word === 'AUTH LOGIN') {
        login = 'user'
        return say('334 VXNlcm5hbWU6')
      }
      if (word.startsWith('AUTH PLAIN ')) {
        const [, name = '', password = ''] = Buffer.from(text.slice(11), 'base64').toString().split('\u0000')
        return enter(name, password)
      }
      if (word === 'QUIT') {
        say('221 2.0.0 closing connection')
        return socket.end()
      }
      if (!signedIn) return say('530 5.7.0 Authentication Required.')
      if (word.startsWith('MAIL FROM:')) {
        from = text.slice(11, -1)
        to = []
        return say('250 2.1.0 OK')
      }
      if (word.startsWith('RCPT TO:')) {
        const address = text.slice(9, -1)
        const refusal = this.rules.refuse[address]
        if (refusal) return say(refusal)
        to.push(address)
        return say('250 2.1.5 OK')
      }
      if (word === 'DATA') {
        data = true
        return say('354  Go ahead')
      }
      return say('502 5.5.1 Unrecognized command')
    }
    socket.on('data', (chunk) => {
      read += chunk.toString('latin1')
      for (;;) {
        if (data) {
          const end = read.indexOf('\r\n.\r\n')
          if (end < 0) return
          this.taken.push({ from, to: [...to], raw: read.slice(0, end + 2).replace(/^\.\./gm, '.') })
          read = read.slice(end + 5)
          data = false
          if (this.rules.afterMail !== null) say(this.rules.afterMail)
          continue
        }
        const end = read.indexOf('\r\n')
        if (end < 0) return
        const text = read.slice(0, end)
        read = read.slice(end + 2)
        line(text)
      }
    })
    say('220 mx.made-up.example ESMTP made-up - msmtp')
  }
}

// ---- a mailbox that can be looked into ---------------------------------------------------------------------------------------------

/** A letter in the made-up mailbox: its whole text (CRLF or not) and when it came. */
export interface MadeUpLetter {
  readonly raw: string
  readonly at: Date
}

const crlf = (text: string): string => text.replace(/\r?\n/g, '\r\n')
/** A MIME text's head (with the blank line that ends it) and what comes after. */
function split(raw: string): { readonly head: string; readonly body: string } {
  const at = raw.indexOf('\r\n\r\n')
  return at < 0 ? { head: `${raw}\r\n\r\n`, body: '' } : { head: raw.slice(0, at + 4), body: raw.slice(at + 4) }
}
function partOf(raw: string, number: number): string | null {
  const { head, body } = split(raw)
  const mark = /boundary="?([^";\r\n]+)"?/i.exec(head.replace(/\r\n[ \t]+/g, ' '))?.[1]
  return mark ? (body.split(`--${mark}`)[number]?.replace(/^\r\n/, '').replace(/\r\n$/, '') ?? null) : null
}
const linesNamed = (head: string, names: readonly string[]): string =>
  `${(head.match(/^[^\s:][^:\r\n]*:[^\r\n]*\r\n(?:[ \t][^\r\n]*\r\n)*/gm) ?? []).filter((line) => names.includes(line.slice(0, line.indexOf(':')).toUpperCase())).join('')}\r\n`

/**
 * A made-up mailbox for reading (IMAP) on this machine, full of letters: it writes down every command, answers only what the app may
 * ask for, and keeps in `wrong` whatever else it was told. `opened` are the letters of which anything was given out.
 */
export class MadeUpMailbox {
  readonly told: string[] = []
  readonly wrong: string[] = []
  readonly opened = new Map<number, string[]>()
  letters: readonly MadeUpLetter[] = []
  password: string | null = 'abcdefghijklmnop'
  validity = 7
  /** The number of the first letter; the next ones count on. */
  first = 101
  /** The letter at which it says "too much, later"; 'ALL': at every one. */
  noAt: number | 'ALL' | null = null
  /** The answer to a sign-in that is refused. */
  signInRefusal = 'NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)'
  readonly #server: Server
  readonly #open = new Set<Socket>()

  constructor() {
    this.#server = createServer((socket) => this.#talk(socket))
  }

  static async start(): Promise<MadeUpMailbox> {
    const made = new MadeUpMailbox()
    await new Promise<void>((resolve) => made.#server.listen(0, '127.0.0.1', resolve))
    return made
  }

  reset(letters: readonly MadeUpLetter[] = this.letters): void {
    this.told.length = 0
    this.wrong.length = 0
    this.opened.clear()
    this.letters = letters
    this.password = 'abcdefghijklmnop'
    this.noAt = null
  }

  async stop(): Promise<void> {
    for (const socket of this.#open) socket.destroy()
    await new Promise<void>((resolve) => this.#server.close(() => resolve()))
  }

  /** The way to it: port 993 leads here, every other port the way of `sending`. */
  road(sending: SmtpRoad): SmtpRoad {
    const { port } = this.#server.address() as AddressInfo
    return {
      ...sending,
      open: (asked, secure, signal) =>
        asked.port !== 993
          ? sending.open(asked, secure, signal)
          : new Promise((resolve, reject) => {
              if (!secure) return reject(new Error('a mailbox is never read without encryption'))
              const socket = connect({ host: '127.0.0.1', port })
              socket.once('connect', () => resolve(socket))
              socket.once('error', reject)
            }),
    }
  }

  #talk(socket: Socket): void {
    this.#open.add(socket)
    socket.on('close', () => this.#open.delete(socket))
    socket.on('error', () => undefined)
    let read = ''
    let signedIn = false
    let looking = false
    const say = (text: string) => socket.write(text, 'latin1')
    const uidOf = (index: number) => this.first + index
    const command = (tag: string, line: string) => {
      this.told.push(line)
      const refuse = () => {
        this.wrong.push(line)
        say(`${tag} BAD not for this app\r\n`)
      }
      if (/^LOGIN /.test(line)) {
        signedIn = this.password !== null && line.endsWith(` "${this.password}"`)
        return say(signedIn ? `* CAPABILITY IMAP4rev1\r\n${tag} OK signed in (Success)\r\n` : `${tag} ${this.signInRefusal}\r\n`)
      }
      if (line === 'LOGOUT') return socket.end(`* BYE\r\n${tag} OK bye\r\n`)
      if (!signedIn) return refuse()
      if (line === 'EXAMINE INBOX') {
        looking = true
        return say(`* FLAGS (\\Answered \\Seen)\r\n* ${this.letters.length} EXISTS\r\n* OK [UIDVALIDITY ${this.validity}] made up\r\n${tag} OK [READ-ONLY] INBOX selected. (Success)\r\n`)
      }
      if (!looking) return refuse()
      const search = /^UID SEARCH UID (\d+):\* SINCE (\S+) OR FROM "([^"]+)" FROM "([^"]+)"$/.exec(line)
      if (search) {
        const since = Date.parse(`${search[2]!.replace(/-/g, ' ')} UTC`)
        const newest = uidOf(this.letters.length - 1)
        const found = this.letters.flatMap((entry, index) => {
          const from = linesNamed(split(crlf(entry.raw)).head, ['FROM']).toLowerCase()
          const inRange = uidOf(index) >= Number(search[1]) || uidOf(index) === newest
          return inRange && entry.at.getTime() >= since && (from.includes(search[3]!) || from.includes(search[4]!)) ? [uidOf(index)] : []
        })
        return say(`* SEARCH${found.map((uid) => ` ${uid}`).join('')}\r\n${tag} OK SEARCH completed (Success)\r\n`)
      }
      const fetch = /^UID FETCH (\d+) \(UID ((?:BODY\.PEEK\[[^\]]+\](?:<0\.\d+>)? ?)+)\)$/.exec(line)
      if (!fetch) return refuse()
      if (this.noAt === 'ALL' || Number(fetch[1]) === this.noAt) return say(`${tag} NO [THROTTLED] made up: too much, later\r\n`)
      const index = Number(fetch[1]) - this.first
      const raw = this.letters[index] ? crlf(this.letters[index]!.raw) : null
      if (raw === null) return say(`${tag} OK Success\r\n`)
      let answer = `* ${index + 1} FETCH (UID ${fetch[1]}`
      for (const [, key, cut] of fetch[2]!.matchAll(/BODY\.PEEK\[([^\]]+)\](?:<0\.(\d+)>)?/g)) {
        const named = /^(?:(\d+)\.)?HEADER\.FIELDS \(([^)]+)\)$/.exec(key!)
        const mime = /^(\d+)\.MIME$/.exec(key!)
        const part = /^(\d+)$/.exec(key!)
        const inside = named?.[1] ? partOf(raw, Number(named[1])) : raw
        const value = named ? (inside === null ? null : linesNamed(split(named[1] ? split(inside).body : inside).head, named[2]!.split(' '))) : mime ? ((found) => (found === null ? null : split(found).head))(partOf(raw, Number(mime[1]))) : part ? ((found) => (found === null ? null : split(found).body))(partOf(raw, Number(part[1]))) : null
        if (!named && !mime && !part) return refuse()
        this.opened.set(Number(fetch[1]), [...(this.opened.get(Number(fetch[1])) ?? []), key!])
        const given = value === null ? null : cut ? value.slice(0, Number(cut)) : value
        answer += ` BODY[${key}]${cut ? '<0>' : ''} ${given === null ? 'NIL' : `{${Buffer.byteLength(given, 'latin1')}}\r\n${given}`}`
      }
      return say(`${answer})\r\n${tag} OK Success\r\n`)
    }
    say('* OK made-up mailbox ready\r\n')
    socket.on('data', (data: Buffer) => {
      read += data.toString('latin1')
      for (let end = read.indexOf('\r\n'); end >= 0; end = read.indexOf('\r\n')) {
        const line = read.slice(0, end)
        read = read.slice(end + 2)
        const at = line.indexOf(' ')
        command(line.slice(0, at), line.slice(at + 1))
      }
    })
  }
}

/**
 * A letter as a mail service writes it when a mail did not arrive (made up), with the check it writes on top of its own; `from`: another
 * server's. `inside`: the words of the mail that came back, as they send it along; `head`: other lines instead of the numbers.
 */
export function returnedLetter(about: { readonly mailId: string; readonly address: string; readonly code?: string; readonly action?: string; readonly diagnostic?: string; readonly from?: string; readonly named?: boolean; readonly words?: string; readonly inside?: string; readonly head?: string; readonly within?: 'mail' | 'nothing' }): string {
  const { mailId, address, code = '5.1.1', action = 'failed', from = 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', named = true } = about
  const own = about.from === undefined
  return `Delivered-To: orders@seed-a.example
Authentication-Results: mx.google.com;
       dkim=${own ? 'pass header.i=@googlemail.com' : 'none'};
       dmarc=${own ? 'pass (p=QUARANTINE sp=QUARANTINE dis=NONE) header.from=googlemail.com' : 'none header.from=customer.example'}
From: ${from}
To: orders@seed-a.example
Auto-Submitted: auto-replied
Subject: Delivery Status Notification (Failure)
${about.head ?? (named ? `References: ${mailId}\nIn-Reply-To: ${mailId}\n` : '')}Message-ID: <${Math.random().toString(36).slice(2)}.GMR@mail.example>
Content-Type: multipart/report; boundary="made-up-mark"; report-type=delivery-status

--made-up-mark
Content-Type: text/plain; charset="UTF-8"

** Address not found **
${about.words ?? `Your message was not delivered to ${address}.`}

--made-up-mark
Content-Type: message/delivery-status

Reporting-MTA: dns; mail.example
Arrival-Date: Tue, 22 Dec 2026 10:00:00 -0800 (PST)
${named ? `X-Original-Message-ID: ${mailId}\n` : ''}
Final-Recipient: rfc822; ${address}
Action: ${action}
Status: ${code}
Diagnostic-Code: smtp; ${about.diagnostic ?? `550-${code} made up`}

${about.within === 'nothing' ? '' : `--made-up-mark
Content-Type: message/rfc822

Message-ID: ${mailId}
From: orders@seed-a.example
To: ${address}
Subject: ${about.inside ?? 'Your order'}

${about.inside ?? 'The words of the mail that came back.'}
`}--made-up-mark--
`
}

