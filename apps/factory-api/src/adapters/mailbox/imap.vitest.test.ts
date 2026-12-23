import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { ReturnedAsk } from '../../platform/email-out/port'
import { LETTERS_A_LOOK, lookForReturned, type ImapVisit } from './imap'
import { MadeUpMailbox, returnedLetter, type MadeUpLetter } from './testing'

/**
 * The wall of the one thing the app reads in a mailbox, on a made-up mailbox of this machine that writes down every command: letters of a
 * mail server only, a report only of a mail that is ours, and never a subject or a word.
 */

const NOW = new Date('2026-12-22T12:00:00.000Z')
const SINCE = new Date('2026-12-19T12:00:00.000Z')
const OURS = '<01a29fae-cb76-72b9-a5f5-4d7981ba163c@seed-a.example>'
const THEIRS = '<written-by-hand-1@mail.example>'
const at = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)
const SECRET = 'the surprise for the birthday'

/** What a real mailbox holds: letters of people, of a bank, of a doctor; none of them is any business of the app. */
const PRIVATE: readonly MadeUpLetter[] = [
  { at: at(30), raw: `From: Ada Alba <ada@customer.example>\nTo: orders@seed-a.example\nSubject: ${SECRET}\nIn-Reply-To: ${OURS}\n\nDo not tell anybody: ${SECRET}.` },
  { at: at(20), raw: `From: "mailer-daemon" <joker@customer.example>\nSubject: ${SECRET}\nIn-Reply-To: ${OURS}\nContent-Type: text/plain\n\n${SECRET}` },
  { at: at(10), raw: `From: Bank <news@bank.example>\nSubject: Your mail did not arrive, failed, 5.1.1\nContent-Type: multipart/mixed; boundary="x"\n\n--x\n\n${SECRET}\n--x--` },
  { at: at(5), raw: `From: The postmaster of Seedtown <postmaster@seedtown.example>\nSubject: ${SECRET}\nContent-Type: text/plain\n\n${SECRET}` },
]

let mailbox: MadeUpMailbox
beforeAll(async () => {
  mailbox = await MadeUpMailbox.start()
})
afterAll(() => mailbox.stop())
beforeEach(() => mailbox.reset(PRIVATE))

const road = () => mailbox.road({ open: () => Promise.reject(new Error('not this way')), secure: async (socket) => socket })
const asked: string[][] = []
const ask = (more: Partial<ReturnedAsk> = {}): ReturnedAsk => ({ since: SINCE, after: null, ours: async (ids) => (asked.push([...ids]), ids.includes(OURS)), sentLately: () => Promise.reject(new Error('only the practice mailbox asks this')), ...more })
const look = (more: Partial<ReturnedAsk> = {}, visit: Partial<ImapVisit> = {}) =>
  lookForReturned({ host: 'imap.mail.example', port: 993, login: { user: 'orders@seed-a.example', password: 'abcdefghijklmnop' }, ask: ask(more), signal: AbortSignal.timeout(5_000), open: (signal) => road().open({ host: 'imap.mail.example', port: 993 }, true, signal), ...visit })

describe('a mailbox full of private letters', () => {
  it('is asked for letters of a mail server only; no letter of a person is opened, not even its subject', async () => {
    expect(await look()).toEqual({ reports: [], letters: 2, strangers: 0, others: 2, at: { validity: 7, uid: 104 } })
    expect(mailbox.wrong).toEqual([])
    // Two were named by the mail service (one calls itself "mailer-daemon", one is written by a person at a postmaster's address): who wrote
    // them and of what kind they are is seen, and that is the end.
    const HEAD = ['HEADER.FIELDS (FROM CONTENT-TYPE IN-REPLY-TO REFERENCES)']
    expect([...mailbox.opened]).toEqual([[102, HEAD], [104, HEAD]])
    expect(mailbox.told.map((line) => line.replace(/"abcdefghijklmnop"/, '"…"'))).toEqual([
      'LOGIN "orders@seed-a.example" "…"',
      'EXAMINE INBOX',
      'UID SEARCH UID 1:* SINCE 19-Dec-2026 OR FROM "mailer-daemon" FROM "postmaster"',
      ...[102, 104].map((uid) => `UID FETCH ${uid} (UID BODY.PEEK[HEADER.FIELDS (FROM CONTENT-TYPE IN-REPLY-TO REFERENCES)])`),
      'LOGOUT',
    ])
  })

  it('gives the report of our mail, and of it no word and no subject', async () => {
    mailbox.reset([...PRIVATE, { at: at(1), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example', words: SECRET, inside: SECRET }) }])
    const found = await look()
    expect(found).toMatchObject({ letters: 3, strangers: 0, others: 2, reports: [{ ids: [OURS], report: { failed: [{ address: 'nobody@customer.example', code: '5.1.1' }] } }] })
    expect(JSON.stringify(found)).not.toContain(SECRET)
    expect(mailbox.opened.get(105)).toEqual(['HEADER.FIELDS (FROM CONTENT-TYPE IN-REPLY-TO REFERENCES)', '2.MIME', '3.MIME', '2'])
    expect(mailbox.wrong).toEqual([])
  })

  it('leaves a letter about a mail somebody wrote by hand: its report is never read', async () => {
    mailbox.reset([{ at: at(1), raw: returnedLetter({ mailId: THEIRS, address: 'friend@home.example', inside: SECRET }) }])
    expect(await look()).toMatchObject({ reports: [], letters: 1, strangers: 1 })
    expect(mailbox.opened.get(101)).not.toContain('2')
  })
})

describe('a letter about our mail', () => {
  it('is known by the number of the mail inside, when its own head names none', async () => {
    mailbox.reset([{ at: at(1), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example', named: false, from: 'postmaster@customer.example' }) }])
    expect((await look()).reports).toMatchObject([{ ids: [OURS], report: { failed: [{ code: '5.1.1' }] } }])
    expect(mailbox.opened.get(101)).toContain('3.HEADER.FIELDS (MESSAGE-ID X-GOOGLE-ORIGINAL-MESSAGE-ID)')
  })

  it('is looked at once: the next look begins after it, and a mailbox numbered anew begins again', async () => {
    mailbox.reset([{ at: at(2), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example' }) }])
    const first = await look()
    expect(first.at).toEqual({ validity: 7, uid: 101 })
    // `102:*` names the newest letter too, as the real ones do: it is not taken a second time.
    expect(await look({ after: first.at })).toMatchObject({ letters: 0, at: { validity: 7, uid: 101 } })
    expect((await look({ after: { validity: 6, uid: 5_000 } })).letters).toBe(1)
  })

  it('comes a few at a time, the oldest first', async () => {
    mailbox.reset(Array.from({ length: LETTERS_A_LOOK + 3 }, (_, index) => ({ at: at(1), raw: returnedLetter({ mailId: OURS, address: `n${index}@customer.example` }) })))
    const first = await look()
    expect([first.letters, first.at.uid]).toEqual([LETTERS_A_LOOK, 100 + LETTERS_A_LOOK])
    expect((await look({ after: first.at })).letters).toBe(3)
  })

  it('older than the days we ask for is not named', async () => {
    mailbox.reset([{ at: at(24 * 6), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example' }) }])
    expect((await look()).letters).toBe(0)
  })
})

describe('no', () => {
  it('a key that is refused says so, and neither the key nor the answer is in the error', async () => {
    mailbox.password = 'another'
    mailbox.signInRefusal = `NO [ALERT] ${SECRET} abcdefghijklmnop`
    const error = await look().catch((caught: Error) => caught)
    expect(error).toMatchObject({ name: 'ImapError', step: 'sign_in', network: null })
    expect(String((error as Error).stack)).not.toContain('abcdefghijklmnop')
    expect(String((error as Error).message)).not.toContain(SECRET)
  })

  it('nobody there, or nobody who answers, ends in time', async () => {
    expect(await look({}, { open: () => Promise.reject(Object.assign(new Error('made up'), { code: 'ECONNREFUSED' })) }).catch((error: Error) => error)).toMatchObject({ step: 'connect', network: 'ECONNREFUSED' })
    expect(await look({ ours: () => new Promise(() => undefined) }, { signal: AbortSignal.timeout(100) }).catch((error: Error) => error)).toMatchObject({ letters: 2 })
    mailbox.reset([{ at: at(1), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example' }) }])
    const { createServer } = await import('node:net')
    const { connect } = await import('node:net')
    const silent = createServer(() => undefined)
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve))
    const open = async () => connect({ host: '127.0.0.1', port: (silent.address() as { port: number }).port })
    expect(await look({}, { open, signal: AbortSignal.timeout(200) }).catch((error: Error) => error)).toMatchObject({ step: 'greeting', network: 'TIMEOUT' })
    await new Promise<void>((resolve) => silent.close(() => resolve()))
  })
})
