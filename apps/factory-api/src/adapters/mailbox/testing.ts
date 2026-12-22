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
