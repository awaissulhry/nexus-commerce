import { describe, expect, it } from 'vitest'
import { fromLine, replyAddress } from './headers'
import {
  DEFAULT_DAILY_LIMIT,
  failureCodeOf,
  fitsToday,
  isMailboxIdentity,
  isNoAnswerProblem,
  isNotTakenProblem,
  isPassingProblem,
  isSignInProblem,
  knownAddressesOf,
  looksLikeAppPassword,
  mailboxAddressOf,
  mailboxPasswordOf,
  mailboxProblemOf,
  mailboxServerOf,
  mailTurnOf,
  mostLimitOf,
  portsToTry,
  nextTurnAt,
  OWN_MAILBOX_REPLY_DOMAIN,
  startLimitOf,
  turnLimit,
  writtenForOf,
  type SmtpPhase,
} from './mailbox'

/** The factory's own mailbox, the pure rules: the choices, what a mail service's answer means, the day's mails. */

const answer = (phase: SmtpPhase, code: number, enhanced: string | null, text = '') => mailboxProblemOf({ phase, code, enhanced, text })

describe('the choices', () => {
  it('knows where the known services take mail, and takes only a public server name and the two safe ports of another', () => {
    expect(mailboxServerOf('GMAIL')).toEqual({ host: 'smtp.gmail.com', port: 465 })
    expect(mailboxServerOf('GMAIL', { host: 'evil.example', port: 25 })).toEqual({ host: 'smtp.gmail.com', port: 465 })
    expect(mailboxServerOf('OUTLOOK')).toEqual({ host: 'smtp.office365.com', port: 587 })
    expect(mailboxServerOf('OTHER', { host: ' Mail.Seed-A.example ', port: 587 })).toEqual({ host: 'mail.seed-a.example', port: 587 })
    expect(mailboxServerOf('OTHER', { host: 'mail.seed-a.example' })).toEqual({ host: 'mail.seed-a.example', port: 465 })
    for (const host of ['', 'localhost', '127.0.0.1', '10.0.0.5', '[::1]', 'postgres', 'mail.seed-a.example/x', 'a b.example']) expect(mailboxServerOf('OTHER', { host, port: 465 }), host).toBeNull()
    expect(mailboxServerOf('OTHER', { host: 'mail.seed-a.example', port: 25 })).toBeNull()
  })

  it('takes the blanks out of a Google app password, and out of no other', () => {
    expect(mailboxPasswordOf('GMAIL', ' abcd efgh ijkl mnop ')).toBe('abcdefghijklmnop')
    expect(mailboxPasswordOf('OTHER', ' two words ')).toBe('two words')
    expect(mailboxPasswordOf('OTHER', 'line\r\nbreak')).toBeNull()
    expect(mailboxPasswordOf('GMAIL', '   ')).toBeNull()
    expect(mailboxPasswordOf('OTHER', 'x'.repeat(257))).toBeNull()
    expect(looksLikeAppPassword('abcd efgh ijkl mnop')).toBe(true)
    expect(looksLikeAppPassword('Summer2026!')).toBe(false)
    expect(mailboxAddressOf(' Orders@Seed-A.example ')).toBe('orders@seed-a.example')
    expect(mailboxAddressOf('orders')).toBeNull()
  })
})

describe('what the mail service said', () => {
  it('tells the sign-in answers apart', () => {
    expect(answer('sign_in', 535, '5.7.8', 'Username and Password not accepted.')).toBe('WRONG_PASSWORD')
    expect(answer('sign_in', 534, '5.7.9', 'Application-specific password required.')).toBe('NEEDS_APP_PASSWORD')
    expect(answer('sign_in', 534, '5.7.14', 'Please log in with your web browser and then try again.')).toBe('SIGN_IN_BLOCKED')
    expect(answer('sign_in', 535, '5.7.139', 'Authentication unsuccessful, basic authentication is disabled.')).toBe('PASSWORDS_OFF')
    expect(answer('sign_in', 454, '4.7.0', 'Too many login attempts, please try again later.')).toBe('TOO_MANY_TRIES')
    for (const problem of ['KEY_LOST', 'WRONG_PASSWORD', 'NEEDS_APP_PASSWORD', 'SIGN_IN_BLOCKED', 'PASSWORDS_OFF']) expect(isSignInProblem(problem), problem).toBe(true)
    for (const problem of ['DAILY_LIMIT', 'NOT_REACHED', null, undefined, 'OTHER']) expect(isSignInProblem(problem), String(problem)).toBe(false)
  })

  it('tells the answers about a mail apart; only a passing one is tried again by itself', () => {
    expect(answer('mail', 550, '5.4.5', 'Daily user sending limit exceeded.')).toBe('DAILY_LIMIT')
    expect(answer('address', 550, '5.4.5')).toBe('DAILY_LIMIT')
    expect(answer('address', 550, '5.1.1', 'The email account that you tried to reach does not exist.')).toBe('ADDRESS_REFUSED')
    expect(answer('mail', 552, '5.3.4', 'Message size exceeds fixed limit')).toBe('TOO_BIG')
    expect(answer('mail', 550, '5.7.1', 'This message was blocked')).toBe('MAIL_REFUSED')
    // "Later": before a mail was begun nobody is served; about one address or one mail only that one waits.
    expect(answer('greeting', 421, '4.7.0', 'Try again later')).toBe('TOO_MANY_TRIES')
    // 421 closes the line: about the whole mailbox, for some minutes; the mail it was about waits as "not now" does.
    expect([answer('address', 421, '4.7.0', 'Too fast'), answer('mail', 421, null), isPassingProblem('TOO_FAST'), isNoAnswerProblem('TOO_FAST'), isNotTakenProblem('TOO_FAST')]).toEqual(['TOO_FAST', 'TOO_FAST', true, false, true])
    for (const code of [450, 451, 454]) expect([answer('address', code, null, 'Domain not found'), answer('mail', code, null)], String(code)).toEqual(['NOT_NOW', 'NOT_NOW'])
    expect([isNoAnswerProblem('NOT_NOW'), isSignInProblem('NOT_NOW'), isPassingProblem('NOT_NOW')]).toEqual([false, false, true])
    expect(answer('greeting', 554, null)).toBe('OTHER')
    expect(['TOO_MANY_TRIES', 'NOT_REACHED', 'NO_SUCH_SERVER'].every(isPassingProblem)).toBe(true)
    // Nobody there, or nobody safe: mails wait, whatever the reason; never for a refused key or a refused mail.
    expect(['TOO_MANY_TRIES', 'NOT_REACHED', 'NO_SUCH_SERVER', 'NOT_SAFE'].every(isNoAnswerProblem)).toBe(true)
    expect(['NOT_SURE', 'WRONG_PASSWORD', 'DAILY_LIMIT', 'MAIL_REFUSED', null].some(isNoAnswerProblem)).toBe(false)
    // A mail that may have gone is never sent twice by itself.
    expect(['NOT_SURE', 'MAIL_REFUSED', 'ADDRESS_REFUSED', 'WRONG_PASSWORD', null].some(isPassingProblem)).toBe(false)
  })
})

describe('the mails of a day', () => {
  it('keeps the last mails of the day for invitations and sign-in links; notices stop first', () => {
    expect(mailTurnOf({ templateKey: 'auth.invitation', onThread: false, canWait: false })).toBe('FIRST')
    // The factory's own bank account changed: before every paper and notice.
    expect(mailTurnOf({ templateKey: 'alarm.bank_account', onThread: false, canWait: false })).toBe('FIRST')
    for (const templateKey of ['auth.portal_sign_in', 'auth.password_reset', 'links.files_renewed']) expect(mailTurnOf({ templateKey, onThread: false, canWait: false }), templateKey).toBe('PUBLIC')
    // Only an invitation or a sign-in may use the whole day; what the app sends by itself with a link never takes the codes' number.
    for (const templateKey of ['shipping.tracking_link', 'shipping.customer_notice', 'request.received', 'sales.claim_link', 'purchasing.questionnaire_link']) expect(mailTurnOf({ templateKey, onThread: false, canWait: false }), templateKey).toBe('LINKS')
    expect(mailTurnOf({ templateKey: 'thread.message', onThread: true, canWait: true })).toBe('NORMAL')
    expect(mailTurnOf({ templateKey: 'thread.message', onThread: true, canWait: false })).toBe('LINKS') // a quote, a purchase order: its link is kept nowhere
    expect(mailTurnOf({ templateKey: 'notifications.digest', onThread: false, canWait: false })).toBe('LAST')
    expect(mailTurnOf({ templateKey: 'portal.notification', onThread: false, canWait: false })).toBe('LAST')
    expect(mailTurnOf({ templateKey: 'auth.password_reset', onThread: false, canWait: false, byOffice: true })).toBe('FIRST') // an administrator sent it
    expect((['FIRST', 'LINKS', 'NORMAL', 'LAST', 'PUBLIC'] as const).map((turn) => turnLimit(100, turn))).toEqual([100, 70, 50, 40, 30])
    expect((['FIRST', 'LINKS', 'NORMAL', 'LAST', 'PUBLIC'] as const).map((turn) => turnLimit(500, turn))).toEqual([500, 400, 380, 304, 100])
    const at = (used: number, turn: 'FIRST' | 'NORMAL' | 'LAST', recipients = 1) => fitsToday({ used, usedPublic: 0, dailyLimit: 100, recipients, turn })
    expect([at(39, 'LAST'), at(40, 'LAST'), at(49, 'NORMAL'), at(50, 'NORMAL'), at(99, 'FIRST'), at(100, 'FIRST')]).toEqual([true, false, true, false, true, false])
    expect(at(45, 'NORMAL', 6)).toBe(false) // every person a mail goes to counts
  })

  it('counts what people without a login ask for alone: papers never shut a customer out, and strangers use up nothing else', () => {
    const code = (used: number, usedPublic: number, dailyLimit = 100) => fitsToday({ used, usedPublic, dailyLimit, recipients: 1, turn: 'PUBLIC' })
    expect(code(80, 0)).toBe(true) // 80 mails of any kind went: a customer still gets a code
    expect([code(29, 29), code(30, 30), code(100, 0), code(5, 5, 20), code(6, 6, 20)]).toEqual([true, false, false, true, false])
    // However many ask: with all papers of the day and all codes gone, twenty are left for invitations.
    for (const limit of [20, 100, 500, 2_000]) expect(limit - turnLimit(limit, 'NORMAL') - turnLimit(limit, 'PUBLIC'), String(limit)).toBe(Math.min(20, limit / 5))
    // The other way round: thirty codes take nothing from the papers (50), nor from a quote after them (20 more), and those nothing from the codes.
    const after = (own: number, turn: 'NORMAL' | 'LINKS' | 'LAST') => fitsToday({ used: own + 30, usedPublic: 30, dailyLimit: 100, recipients: 1, turn })
    expect([after(49, 'NORMAL'), after(50, 'NORMAL'), after(50, 'LINKS'), after(69, 'LINKS'), after(70, 'LINKS'), after(39, 'LAST'), after(40, 'LAST')]).toEqual([true, false, true, true, false, true, false])
    expect(fitsToday({ used: 70, usedPublic: 0, dailyLimit: 100, recipients: 1, turn: 'LINKS' })).toBe(false) // thirty are the codes', asked for or not
    // One mail to very many people takes what is left before the codes' number, never that number.
    const big = (used: number) => fitsToday({ used, usedPublic: 0, dailyLimit: 100, recipients: 51, turn: 'NORMAL' })
    expect([big(0), big(19), big(20), big(49)]).toEqual([true, true, false, false])
    const many = (used: number, recipients = 45) => fitsToday({ used, usedPublic: 0, dailyLimit: 50, recipients, turn: 'NORMAL' })
    expect([many(0), many(5), many(6), many(0, 51)]).toEqual([true, true, false, false])
  })

  it('reads whom a mail was written for, and nothing it does not know', () => {
    const kept = [{ kind: 'CONTACT', id: 'c1', at: 'to/0' }, { kind: 'USER', id: 'u1', at: 'bcc/12' }]
    expect(writtenForOf(kept)).toEqual(kept)
    expect(writtenForOf([null, { kind: 'CONTACT', id: 1, at: 'to/0' }, { kind: 'X', id: 'c', at: 'to/0' }, { kind: 'USER', id: 'c', at: 'subject' }])).toEqual([])
    expect(writtenForOf(undefined)).toEqual([])
  })

  it('reads whose address a person let through when the mail was written', () => {
    expect([...knownAddressesOf([{ address: 'Ada@Customer.example', parties: ['p2', 'p3'] }])]).toEqual(['ada@customer.example|p2', 'ada@customer.example|p3'])
    for (const nothing of [null, undefined, 'x', [null], [{ address: null, parties: null }]]) expect(knownAddressesOf(nothing).size).toBe(0)
  })

  it('starts careful, and never lets a person go over what the mail service itself allows', () => {
    const free = `owner@${['gmail', 'com'].join('.')}`
    expect([startLimitOf('GMAIL', free), mostLimitOf('GMAIL', free)]).toEqual([DEFAULT_DAILY_LIMIT, 500])
    expect([startLimitOf('GMAIL', 'orders@seed-a.example'), mostLimitOf('GMAIL', 'orders@seed-a.example')]).toEqual([500, 2_000]) // Google at work
    expect([startLimitOf('OTHER', 'orders@seed-a.example'), mostLimitOf('OTHER', 'orders@seed-a.example')]).toEqual([DEFAULT_DAILY_LIMIT, 10_000])
    expect([portsToTry('GMAIL', 465), portsToTry('OTHER', 587), portsToTry('OUTLOOK', 587)]).toEqual([[465, 587], [587, 465], [587]])
  })

  it('says when the next normal mail can go', () => {
    const now = new Date('2026-12-22T12:00:00.000Z')
    const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000)
    expect(nextTurnAt([{ at: hoursAgo(3), recipients: 5, isPublic: false }], 20, now)).toBeNull()
    const full = [{ at: hoursAgo(2), recipients: 9, isPublic: false }, { at: hoursAgo(20), recipients: 7, isPublic: false }]
    expect(nextTurnAt(full, 20, now)).toEqual(new Date(now.getTime() + 4 * 3_600_000))
    expect(nextTurnAt([{ at: hoursAgo(3), recipients: 5, isPublic: false }, { at: hoursAgo(1), recipients: 6, isPublic: true }], 20, now)).toBeNull() // codes hold no paper back
  })
})

describe('an identity of the mailbox', () => {
  it('has no reply address of ours: the answer goes to the mailbox', () => {
    expect(replyAddress('abc', OWN_MAILBOX_REPLY_DOMAIN)).toBeNull()
    expect(replyAddress('abc', 'reply.seed-a.example')).toBe('r-abc@reply.seed-a.example')
    expect(isMailboxIdentity({ replyDomain: OWN_MAILBOX_REPLY_DOMAIN })).toBe(true)
    expect(isMailboxIdentity({ replyDomain: 'reply.seed-a.example' })).toBe(false)
    expect(fromLine({ domain: 'seed-a.example', fromAddress: 'orders@seed-a.example', displayName: 'Seed A', displayNamePolicy: 'COMPANY' }, { name: 'Ada', email: 'ada@seed-a.example' })).toEqual({ name: 'Seed A', address: 'orders@seed-a.example' })
  })

  it('reads why an older mail did not go from its text', () => {
    expect(failureCodeOf({ failureCode: 'TOO_BIG', lastError: 'x' })).toBe('TOO_BIG')
    expect(failureCodeOf({ failureCode: null, lastError: 'suppressed: 1 recipient(s) bounced or complained before' })).toBe('BLOCKED_ADDRESS')
    expect(failureCodeOf({ failureCode: null, lastError: 'the sending identity is disabled or not verified in SES' })).toBe('NO_MAILBOX')
    expect(failureCodeOf({ failureCode: null, lastError: 'GatewayCallFailed: mail.send failed' })).toBeNull()
  })
})
