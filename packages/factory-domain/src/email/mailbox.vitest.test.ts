import { describe, expect, it } from 'vitest'
import { fromLine, replyAddress } from './headers'
import {
  DEFAULT_DAILY_LIMIT,
  failureCodeOf,
  fitsToday,
  isMailboxIdentity,
  isPassingProblem,
  isSignInProblem,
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
    for (const problem of ['WRONG_PASSWORD', 'NEEDS_APP_PASSWORD', 'SIGN_IN_BLOCKED', 'PASSWORDS_OFF']) expect(isSignInProblem(problem), problem).toBe(true)
    for (const problem of ['DAILY_LIMIT', 'NOT_REACHED', null, undefined, 'OTHER']) expect(isSignInProblem(problem), String(problem)).toBe(false)
  })

  it('tells the answers about a mail apart; only a passing one is tried again by itself', () => {
    expect(answer('mail', 550, '5.4.5', 'Daily user sending limit exceeded.')).toBe('DAILY_LIMIT')
    expect(answer('address', 550, '5.4.5')).toBe('DAILY_LIMIT')
    expect(answer('address', 550, '5.1.1', 'The email account that you tried to reach does not exist.')).toBe('ADDRESS_REFUSED')
    expect(answer('mail', 552, '5.3.4', 'Message size exceeds fixed limit')).toBe('TOO_BIG')
    expect(answer('mail', 550, '5.7.1', 'This message was blocked')).toBe('MAIL_REFUSED')
    expect(answer('mail', 421, '4.7.0', 'Try again later')).toBe('TOO_MANY_TRIES')
    expect(answer('greeting', 554, null)).toBe('OTHER')
    expect(['TOO_MANY_TRIES', 'NOT_REACHED', 'NO_SUCH_SERVER'].every(isPassingProblem)).toBe(true)
    // A mail that may have gone is never sent twice by itself.
    expect(['NOT_SURE', 'MAIL_REFUSED', 'ADDRESS_REFUSED', 'WRONG_PASSWORD', null].some(isPassingProblem)).toBe(false)
  })
})

describe('the mails of a day', () => {
  it('keeps the last mails of the day for invitations and sign-in links; notices stop first', () => {
    expect(mailTurnOf({ templateKey: 'auth.invitation', onThread: false })).toBe('FIRST')
    expect(mailTurnOf({ templateKey: 'auth.portal_sign_in', onThread: false })).toBe('FIRST')
    expect(mailTurnOf({ templateKey: 'shipping.tracking_link', onThread: false })).toBe('FIRST')
    expect(mailTurnOf({ templateKey: 'thread.message', onThread: true })).toBe('NORMAL')
    expect(mailTurnOf({ templateKey: 'notifications.digest', onThread: false })).toBe('LAST')
    expect(mailTurnOf({ templateKey: 'portal.notification', onThread: false })).toBe('LAST')
    expect([turnLimit(400, 'FIRST'), turnLimit(400, 'NORMAL'), turnLimit(400, 'LAST')]).toEqual([400, 340, 280])
    const at = (used: number, turn: 'FIRST' | 'NORMAL' | 'LAST', recipients = 1) => fitsToday({ used, dailyLimit: 400, recipients, turn })
    expect([at(279, 'LAST'), at(280, 'LAST'), at(339, 'NORMAL'), at(340, 'NORMAL'), at(399, 'FIRST'), at(400, 'FIRST')]).toEqual([true, false, true, false, true, false])
    expect(at(335, 'NORMAL', 6)).toBe(false) // every person a mail goes to counts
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
    expect(nextTurnAt([{ at: hoursAgo(3), recipients: 5 }], 20, now)).toBeNull()
    const full = [{ at: hoursAgo(2), recipients: 10 }, { at: hoursAgo(20), recipients: 7 }]
    expect(nextTurnAt(full, 20, now)).toEqual(new Date(now.getTime() + 4 * 3_600_000))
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
