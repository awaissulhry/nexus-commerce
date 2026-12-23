import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { RETURN_SERVICES } from '@nexus/factory-domain/email/returned'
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
const ask = (more: Partial<ReturnedAsk> = {}): ReturnedAsk => ({ since: SINCE, after: null, stuck: null, ours: async (id) => id === OURS, sentLately: () => Promise.reject(new Error('only the practice mailbox asks this')), ...more })
const look = (more: Partial<ReturnedAsk> = {}, visit: Partial<ImapVisit> = {}) =>
  lookForReturned({ host: 'imap.mail.example', port: 993, login: { user: 'orders@seed-a.example', password: 'abcdefghijklmnop' }, own: RETURN_SERVICES.GMAIL!, ask: ask(more), signal: AbortSignal.timeout(5_000), open: (signal) => road().open({ host: 'imap.mail.example', port: 993 }, true, signal), ...visit })

describe('a mailbox full of private letters', () => {
  it('is asked for letters of a mail server only; no letter of a person is opened, not even its subject', async () => {
    expect(await look()).toEqual({ reports: [], letters: 2, strangers: 0, others: 2, skipped: 0, stuck: null, mailboxRefuses: false, at: { validity: 7, uid: 104 } })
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
    expect(found).toMatchObject({ letters: 3, strangers: 0, others: 2, reports: [{ mailId: OURS, own: true, report: { failed: [{ address: 'nobody@customer.example', code: '5.1.1' }] } }] })
    expect(JSON.stringify(found)).not.toContain(SECRET)
    expect(mailbox.opened.get(105)).toEqual(['HEADER.FIELDS (FROM CONTENT-TYPE IN-REPLY-TO REFERENCES)', '2.MIME', '3.MIME', '3.HEADER.FIELDS (MESSAGE-ID X-GOOGLE-ORIGINAL-MESSAGE-ID)', 'HEADER.FIELDS (FROM AUTHENTICATION-RESULTS)', '2'])
    expect(mailbox.wrong).toEqual([])
  })

  it('leaves a letter about a mail somebody wrote by hand: its report is never read', async () => {
    mailbox.reset([{ at: at(1), raw: returnedLetter({ mailId: THEIRS, address: 'friend@home.example', inside: SECRET }) }])
    expect(await look()).toMatchObject({ reports: [], letters: 1, strangers: 1 })
    expect(mailbox.opened.get(101)).not.toContain('2')
  })
})

describe('a letter about our mail', () => {
  it('is known by the ONE mail that came back: a mail written by hand in a conversation that ours began is not ours', async () => {
    // Somebody answers by hand in Gmail, and that answer comes back: its conversation names our mail, its own number is another one.
    const chain = `In-Reply-To: ${THEIRS}\nReferences: ${OURS}\n ${THEIRS}\n`
    const cases = {
      'the mail inside is theirs': returnedLetter({ mailId: THEIRS, address: 'nobody@customer.example', head: chain, inside: SECRET }),
      'the head says ours, the mail inside is theirs': returnedLetter({ mailId: THEIRS, address: 'nobody@customer.example', head: `In-Reply-To: ${OURS}\n`, inside: SECRET }),
      'nothing inside, it answers theirs': returnedLetter({ mailId: THEIRS, address: 'nobody@customer.example', head: chain, within: 'nothing' }),
      'nothing inside, the last of the conversation is theirs': returnedLetter({ mailId: THEIRS, address: 'nobody@customer.example', head: `References: ${OURS} ${THEIRS}\n`, within: 'nothing' }),
    }
    for (const [why, raw] of Object.entries(cases)) {
      mailbox.reset([{ at: at(1), raw }])
      expect(await look(), why).toMatchObject({ reports: [], letters: 1, strangers: 1 })
      expect(mailbox.opened.get(101), why).not.toContain('2')
    }
  })

  it('is known without the mail inside too, and by the number we gave when Google gave another one', async () => {
    mailbox.reset([{ at: at(1), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example', head: `References: ${THEIRS} ${OURS}\n`, within: 'nothing' }) }, { at: at(1), raw: returnedLetter({ mailId: `<new-1@mail.example>\nX-Google-Original-Message-ID: ${OURS}`, address: 'nobody@customer.example', named: false }) }])
    expect((await look()).reports).toMatchObject([{ mailId: OURS, own: true }, { mailId: OURS, own: true }])
  })

  it('says whether Google itself wrote it: anybody can call himself a mail server', async () => {
    mailbox.reset([
      { at: at(1), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example', from: 'postmaster@customer.example' }) },
      { at: at(1), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example', from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>' }) }, // the name, without Google's own check
      { at: at(1), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example' }) },
    ])
    expect((await look()).reports.map((report) => report.own)).toEqual([false, false, true])
  })

  it('at which the mail service says "later" is not lost: the look ends before it, and the next one begins with it', async () => {
    mailbox.reset([1, 2, 3].map(() => ({ at: at(1), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example' }) })))
    mailbox.noAt = 102
    const first = await look()
    expect([first.letters, first.reports.length, first.at.uid]).toEqual([1, 1, 101])
    mailbox.noAt = null
    expect((await look({ after: first.at })).letters).toBe(2)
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

  it('is about the key only when the mail service says that; every other no may be gone in a moment', async () => {
    const said = async (answer: string) => {
      mailbox.password = 'another'
      mailbox.signInRefusal = answer
      return ((await look().catch((caught: Error) => caught)) as { wrongKey?: boolean }).wrongKey
    }
    for (const answer of ['NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)', 'NO [ALERT] Application-specific password required: https://support.example.com (Failure)', 'NO [EXPIRED] made up']) expect(await said(answer), answer).toBe(true)
    for (const answer of ['NO [UNAVAILABLE] Temporary System Error (Failure)', 'NO [ALERT] Too many simultaneous connections. (Failure)', 'NO', 'BAD made up']) expect(await said(answer), answer).toBe(false)
  })

  it('to one letter for ever hides no other: the third time the next one is asked too, and when that comes, the refused one is stepped over and counted', async () => {
    mailbox.reset([1, 2, 3].map(() => ({ at: at(1), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example' }) })))
    mailbox.noAt = 102
    let last = await look()
    const seen = [[last.letters, last.skipped, last.stuck]]
    for (const _ of [1, 2]) {
      last = await look({ after: last.at, stuck: last.stuck })
      seen.push([last.letters, last.skipped, last.stuck])
    }
    expect(seen).toEqual([[1, 0, { uid: 102, times: 1 }], [0, 0, { uid: 102, times: 2 }], [2, 1, null]])
    expect([last.reports.length, last.at.uid]).toEqual([1, 103])
  })

  it('to every letter is the mailbox, not the letter: none is stepped over, however often, and all of them come when it answers again', async () => {
    mailbox.reset([1, 2, 3, 4].map(() => ({ at: at(1), raw: returnedLetter({ mailId: OURS, address: 'nobody@customer.example' }) })))
    mailbox.noAt = 'ALL'
    let last = await look()
    for (let times = 2; times <= 7; times++) {
      last = await look({ after: last.at, stuck: last.stuck })
      expect([last.letters, last.skipped, last.stuck, last.at.uid]).toEqual([0, 0, { uid: 101, times }, 0])
      // Twice only this letter was asked; from the third time on the next one too, and it is the mailbox that says no.
      expect(last.mailboxRefuses).toBe(times >= 3)
    }
    mailbox.noAt = null
    expect(await look({ after: last.at, stuck: last.stuck })).toMatchObject({ letters: 4, skipped: 0, stuck: null, at: { uid: 104 } })
    // The refused one is the last there is: it waits quietly for the next one, which will tell.
    mailbox.noAt = 104
    expect(await look({ after: { validity: 7, uid: 103 }, stuck: { uid: 104, times: 5 } })).toMatchObject({ letters: 0, skipped: 0, stuck: { uid: 104, times: 6 }, mailboxRefuses: false, at: { uid: 103 } })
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
