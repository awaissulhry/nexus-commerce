import type { Socket } from 'node:net'
import { fieldOf, isOwnWriter, isReturnWriter, readReturnReport, returnedMailId } from '@nexus/factory-domain/email/returned'
import type { MailboxService } from '@nexus/factory-domain/email/mailbox'
import type { ReturnedAsk, ReturnedLetter, ReturnedLetters } from '../../platform/email-out/port'

/**
 * One look into the factory's own mailbox for letters that say "this mail did not arrive" (RFC 3501, no npm package). THE WALL:
 *
 *   one door     `lookForReturned`, and nothing else: there is no way from here to read a letter
 *   eight words  whatever is said to the mail service is one of ALLOWED, checked right before it is written. The mailbox is opened with
 *                EXAMINE (read only) and every part is asked with PEEK: nothing is ever deleted, moved, answered or marked as read
 *   whose        the mail service itself is asked for letters of a mail server (mailer-daemon, postmaster) of the last days, so no
 *                other letter's number is even known here
 *   ours         of such a letter first only its writer, its kind and the number of the mail it is about; the kinds of its parts only
 *                when it is a report at all. ONE number decides, the mail that came back itself (factory-domain returnedMailId): is it not one of
 *                ours, the letter is left, also when the conversation began with a mail of ours. The app never learns more of it
 *   what         of ours only the report (`message/delivery-status`): never the subject, the words, or the mail that came back
 *   kept         which mail, which address, which code. No answer of the mail service is logged, kept or thrown
 */

/** Everything this app can say to a mailbox. */
const ALLOWED: readonly RegExp[] = [
  /^LOGIN "(?:[^"\\\r\n]|\\["\\])+" "(?:[^"\\\r\n]|\\["\\])+"$/,
  /^EXAMINE INBOX$/,
  /^UID SEARCH UID \d+:\* SINCE \d{1,2}-[A-Z][a-z]{2}-\d{4} OR FROM "mailer-daemon" FROM "postmaster"$/,
  /^UID FETCH \d+ \(UID BODY\.PEEK\[HEADER\.FIELDS \(FROM CONTENT-TYPE IN-REPLY-TO REFERENCES\)\]\)$/,
  /^UID FETCH \d+ \(UID BODY\.PEEK\[2\.MIME\] BODY\.PEEK\[3\.MIME\]\)$/,
  /^UID FETCH \d+ \(UID BODY\.PEEK\[3\.HEADER\.FIELDS \(MESSAGE-ID X-GOOGLE-ORIGINAL-MESSAGE-ID\)\]\)$/,
  /^UID FETCH \d+ \(UID BODY\.PEEK\[HEADER\.FIELDS \(FROM AUTHENTICATION-RESULTS\)\] BODY\.PEEK\[2\]<0\.32768>\)$/,
  /^LOGOUT$/,
]

export type ImapStep = 'connect' | 'greeting' | 'sign_in' | 'look'

export class ImapError extends Error {
  override name = 'ImapError'
  constructor(
    readonly step: ImapStep,
    message: string,
    /** The network's word (`ECONNREFUSED`, `TIMEOUT`, a certificate's), when nobody answered; null: the mail service said no. */
    readonly network: string | null,
    /** The mail service's own word that the KEY is wrong. Any other no may be gone in a moment. */
    readonly wrongKey = false,
  ) {
    super(message)
  }
}

/** Where such a mailbox is read. It stands here and nowhere else (scripts/factory/check-mailbox-reading.mjs). */
export const READING_SERVERS: Readonly<Partial<Record<MailboxService, { readonly host: string; readonly port: 993 }>>> = Object.freeze({ GMAIL: { host: 'imap.gmail.com', port: 993 } })

/** "The key is wrong", as mail services say it (RFC 5530), and as Google says it when it wants an app password. */
const WRONG_KEY = /\[(?:AUTHENTICATIONFAILED|AUTHORIZATIONFAILED|EXPIRED)\]|\binvalid credentials\b|\bapplication-specific password required\b/i

export interface ImapVisit {
  readonly host: string
  readonly port: number
  readonly login: { readonly user: string; readonly password: string }
  /** How this mail service's own letters are known (RETURN_SERVICES). */
  readonly own: { readonly domain: string; readonly checks: string }
  readonly ask: ReturnedAsk
  readonly signal: AbortSignal
  /** The encrypted connection to the server (smtp.ts: DNS without our side, a good certificate). */
  readonly open: (signal: AbortSignal) => Promise<Socket>
}

const MAX_ANSWER = 512 * 1024
/** At most so many letters in one look; the rest is for the next one. */
export const LETTERS_A_LOOK = 25

/** One answer of the server: its lines as text, and between them the literals (`{12}` and twelve bytes). */
type Piece = string | Buffer
interface Said {
  readonly no: boolean
  /** A no: is it about the key? (Its words themselves go nowhere.) */
  readonly wrongKey: boolean
  readonly lines: readonly (readonly Piece[])[]
}

/** The talk: one command, then everything until its own answer. */
class Talk {
  #read = Buffer.alloc(0)
  #pieces: Piece[] = []
  #need = 0
  #lines: Piece[][] = []
  #wake: (() => void) | null = null
  #ended: Error | null = null
  #count = 0

  constructor(
    readonly socket: Socket,
    readonly signal: AbortSignal,
  ) {
    socket.on('data', this.#onData)
    socket.on('error', this.#end)
    socket.on('close', this.#onClose)
    signal.addEventListener('abort', this.#aborted)
    if (signal.aborted) this.#aborted()
  }

  #aborted = () => this.#end(Object.assign(new Error('the wait ended'), { code: 'TIMEOUT' }))
  #onClose = () => this.#end(Object.assign(new Error('the mail service hung up'), { code: 'ECONNRESET' }))
  #end = (error: Error) => {
    this.#ended ??= error
    this.socket.destroy()
    this.#wake?.()
  }
  #onData = (data: Buffer) => {
    this.#read = Buffer.concat([this.#read, data])
    if (this.#read.length > MAX_ANSWER) return this.#end(Object.assign(new Error('an answer longer than any we asked for'), { code: 'TOO_LONG' }))
    this.#parse()
    this.#wake?.()
  }

  #parse() {
    for (;;) {
      if (this.#need > 0) {
        if (this.#read.length < this.#need) return
        this.#pieces.push(this.#read.subarray(0, this.#need))
        this.#read = this.#read.subarray(this.#need)
        this.#need = 0
      }
      const end = this.#read.indexOf('\r\n')
      if (end < 0) return
      const line = this.#read.subarray(0, end).toString('latin1')
      this.#read = this.#read.subarray(end + 2)
      this.#pieces.push(line)
      const literal = /\{(\d{1,9})\}$/.exec(line)
      if (literal) {
        this.#need = Number(literal[1])
        if (this.#need > MAX_ANSWER) return this.#end(Object.assign(new Error('a part bigger than any we asked for'), { code: 'TOO_LONG' }))
        if (this.#need > 0) continue
        this.#pieces.push(Buffer.alloc(0))
        continue
      }
      this.#lines.push(this.#pieces)
      this.#pieces = []
    }
  }

  async line(): Promise<readonly Piece[]> {
    while (this.#lines.length === 0) {
      if (this.#ended) throw this.#ended
      await new Promise<void>((resolve) => (this.#wake = resolve))
      this.#wake = null
    }
    return this.#lines.shift()!
  }

  async say(command: string): Promise<Said> {
    if (!ALLOWED.some((allowed) => allowed.test(command))) throw new Error('This is not a thing the app may say to a mailbox.')
    if (this.#ended) throw this.#ended
    const tag = `a${++this.#count}`
    this.socket.write(`${tag} ${command}\r\n`)
    const lines: (readonly Piece[])[] = []
    for (;;) {
      const line = await this.line()
      const head = typeof line[0] === 'string' ? line[0] : ''
      if (head.startsWith(`${tag} `)) {
        const no = !/^\S+ OK\b/i.test(head)
        return { no, wrongKey: no && WRONG_KEY.test(head), lines }
      }
      lines.push(line)
    }
  }

  close() {
    this.signal.removeEventListener('abort', this.#aborted)
    this.#ended ??= new Error('closed')
    this.socket.on('error', () => undefined)
    this.socket.destroySoon()
  }
}

const quoted = (text: string): string => `"${text.replace(/(["\\])/g, '\\$1')}"`
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayOf = (date: Date): string => `${date.getUTCDate()}-${MONTHS[date.getUTCMonth()]}-${date.getUTCFullYear()}`
const textOf = (line: readonly Piece[]): string => line.filter((piece): piece is string => typeof piece === 'string').join(' ')

/** The parts of the FETCH answer about this letter, by what was asked (`2.MIME`); a part that is not there is missing. */
function partsOf(said: Said, uid: number): Map<string, string> | null {
  for (const line of said.lines) {
    if (!/^\* \d+ FETCH \(/i.test(String(line[0])) || !new RegExp(`\\bUID ${uid}\\b`, 'i').test(textOf(line))) continue
    const parts = new Map<string, string>()
    line.forEach((piece, index) => {
      if (typeof piece !== 'string') return
      const next = line[index + 1]
      const key = /BODY\[([^\]]*)\](?:<\d+>)? \{\d+\}$/i.exec(piece)?.[1]
      if (key !== undefined && next instanceof Buffer) parts.set(key.toUpperCase(), next.toString('latin1'))
      for (const short of piece.matchAll(/BODY\[([^\]]*)\](?:<\d+>)? "((?:[^"\\]|\\.)*)"/gi)) parts.set(short[1]!.toUpperCase(), short[2]!.replace(/\\(.)/g, '$1'))
    })
    return parts
  }
  return null
}

const HEAD = 'HEADER.FIELDS (FROM CONTENT-TYPE IN-REPLY-TO REFERENCES)'
const INNER = '3.HEADER.FIELDS (MESSAGE-ID X-GOOGLE-ORIGINAL-MESSAGE-ID)'
const CHECKED = 'HEADER.FIELDS (FROM AUTHENTICATION-RESULTS)'
const kindOf = (mime: string): string => fieldOf(mime, 'content-type').toLowerCase().split(';')[0]!.trim()

/** After so many looks in which the mail service refuses the same letter, the next letter is asked too. */
const MAX_TIMES_REFUSED = 3
/** A no in the middle of a letter: "too much, later", or this one never. */
class NotNow extends Error {}

/** One letter: its report when the ONE mail it is about is ours, else whose it is not. */
async function letter(talk: Talk, uid: number, ask: ReturnedAsk, own: ImapVisit['own']): Promise<ReturnedLetter | 'STRANGER' | 'NO_REPORT'> {
  const parts = async (asked: string) => {
    const said = await talk.say(`UID FETCH ${uid} (UID ${asked})`)
    if (said.no) throw new NotNow()
    return partsOf(said, uid)
  }
  const head = (await parts(`BODY.PEEK[${HEAD}]`))?.get(HEAD) ?? ''
  if (!isReturnWriter(fieldOf(head, 'from')) || kindOf(head) !== 'multipart/report') return 'NO_REPORT'
  const kinds = await parts('BODY.PEEK[2.MIME] BODY.PEEK[3.MIME]')
  if (kindOf(kinds?.get('2.MIME') ?? '') !== 'message/delivery-status') return 'NO_REPORT'
  // The number of the mail inside, and no other line of it; without one, the number the letter answers.
  const inside = kindOf(kinds?.get('3.MIME') ?? '') === 'message/rfc822' ? ((await parts(`BODY.PEEK[${INNER}]`))?.get(INNER) ?? '') : null
  const mailId = returnedMailId(head, inside)
  if (mailId === null || !(await ask.ours(mailId))) return 'STRANGER'
  const said = await parts(`BODY.PEEK[${CHECKED}] BODY.PEEK[2]<0.32768>`)
  return { mailId, own: isOwnWriter(said?.get(CHECKED) ?? '', own), report: readReturnReport(said?.get('2') ?? '') }
}

/** Looks once: which of our mails came back since the last look. */
export async function lookForReturned(visit: ImapVisit): Promise<ReturnedLetters> {
  const { login, ask, signal } = visit
  let step: ImapStep = 'connect'
  let talk: Talk | null = null
  const need = (said: Said): Said => {
    // What the mail service said is not repeated: it can hold words of a letter.
    if (said.no) throw new ImapError(step, `the mail service said no (${step})`, null, step === 'sign_in' && said.wrongKey)
    return said
  }
  try {
    if (!/^[\x20-\x7e]+$/.test(`${login.user}${login.password}`)) throw new ImapError('sign_in', 'the key has letters that cannot be said here', null, true)
    talk = new Talk(await visit.open(signal), signal)
    step = 'greeting'
    if (!/^\* (OK|PREAUTH)\b/i.test(String((await talk.line())[0]))) throw new ImapError('greeting', 'the mail service is not ready', null)
    step = 'sign_in'
    need(await talk.say(`LOGIN ${quoted(login.user)} ${quoted(login.password)}`))
    step = 'look'
    const box = need(await talk.say('EXAMINE INBOX'))
    const validity = Number(/\[UIDVALIDITY (\d+)\]/i.exec(box.lines.map(textOf).join('\n'))?.[1] ?? 0)
    // Another numbering (the mailbox was made anew): begin again; the days still hold it back.
    const from = ask.after && ask.after.validity === validity ? ask.after.uid + 1 : 1
    const found = need(await talk.say(`UID SEARCH UID ${from}:* SINCE ${dayOf(ask.since)} OR FROM "mailer-daemon" FROM "postmaster"`))
    const uids = found.lines
      .map(textOf)
      .filter((line) => /^\* SEARCH\b/i.test(line))
      .flatMap((line) => line.split(/\s+/).slice(2).map(Number))
      // `n:*` always gives the newest letter too, also when its number is smaller.
      .filter((uid) => Number.isInteger(uid) && uid >= from)
      .sort((a, b) => a - b)
      .slice(0, LETTERS_A_LOOK)
    const out = { reports: [] as ReturnedLetter[], strangers: 0, others: 0, skipped: 0 }
    /** So many letters lie behind us. */
    let done = 0
    /** The letter that was refused now. */
    let refused: ReturnedLetters['stuck'] = null
    let mailboxRefuses = false
    for (const [index, uid] of uids.entries()) {
      const one = await letter(talk, uid, ask, visit.own).catch((error: unknown) => {
        if (error instanceof NotNow) return null
        throw error
      })
      if (one === null) {
        // Two of them: it is the mailbox, not the letter. The place stays before the first one.
        if (refused) {
          mailboxRefuses = true
          break
        }
        const times = ask.stuck?.uid === uid && ask.after?.validity === validity ? ask.stuck.times + 1 : 1
        refused = { uid, times }
        if (times < MAX_TIMES_REFUSED) break
        // For the third time: does the mailbox answer for the next letter? Only then it is this one, and it must not hide the others for ever.
        continue
      }
      if (refused) out.skipped++
      refused = null
      if (one === 'STRANGER') out.strangers++
      else if (one === 'NO_REPORT') out.others++
      else out.reports.push(one)
      done = index + 1
    }
    await talk.say('LOGOUT').catch(() => null)
    return { ...out, letters: done, stuck: refused, mailboxRefuses, at: { validity, uid: uids[done - 1] ?? from - 1 } }
  } catch (error) {
    if (error instanceof ImapError) throw error
    throw new ImapError(step, `${step}: ${(error as NodeJS.ErrnoException).code ?? 'failed'}`, (error as NodeJS.ErrnoException).code ?? 'OTHER')
  } finally {
    talk?.close()
  }
}
