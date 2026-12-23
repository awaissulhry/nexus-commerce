import { createElement, type ComponentType, type ReactNode } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EMAIL_FAILURE_CODES, EMAIL_WAIT_REASONS, MAIL_REFUSALS, MAILBOX_PROBLEMS } from '@nexus/factory-domain/email/mailbox'
import { RETURN_REASONS } from '@nexus/factory-domain/email/returned'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider, useT } from '../../../../lib/i18n/provider'
import { MailNowProvider, type MailNow } from '../../../../lib/mail-now/context'
import { MailNowLine, type MailOf } from '../../../../lib/mail-now/view/MailNowLine'
import type { IntegrationAccount } from '../api'
import { sendPaper, type MailboxState, type NotGoneMail, type Waited, type WaitedPaper, sendPerson } from './api'
import { checkable, draftProblems, EMPTY_DRAFT, firstNames, linesOf, mailLine, nearlyFull, passwordHint, refusalKey, tickedAtFirst, viewOf, waitedCount, whyKey, opensTechnician } from './model'
import { ConnectionsHomeView, type HomeModel } from './view/ConnectionsHomeView'
import { MailboxWindow, PauseWindow, ReturnedWindow, type MailboxWindowModel } from './view/MailboxWindow'
import { MailCard } from './view/MailCard'
import { MovedWindow, NotSentList, StopWindow } from './view/MailLists'
import { CodesWindow, WaitedWindow } from './view/WaitedWindow'

// The windows draw in the page's body: here in place, so their words can be read.
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), createPortal: (node: unknown) => node }))
vi.mock('@nexus/ui/components/useHydrated', () => ({ useHydrated: () => true }))
vi.stubGlobal('document', { body: null, activeElement: null })

/** The page Connections: a state is only said when it is there, every line says what to do until then, and the key is never drawn. */

const NOW = '2026-12-22T12:00:00.000Z'
const NONE: MailboxState = { status: 'NOT_CONNECTED', canManage: true, mode: 'LIVE', otherSender: false, mailbox: null, queue: null }
const BOX: MailboxState = {
  status: 'WORKS',
  canManage: true,
  mode: 'LIVE',
  otherSender: false,
  mailbox: { accountId: 'm1', version: 3, service: 'GMAIL', address: 'orders@seed-a.example', host: 'smtp.gmail.com', port: 465, mode: 'LIVE', connectedAt: NOW, testedAt: NOW, lastSentAt: '2026-12-22T10:41:00.000Z', problem: null, returned: { possible: true, on: true, problem: null, lookedAt: '2026-12-22T11:55:00.000Z', found: 2 } },
  queue: { used: 12, papers: 12, dailyLimit: 400, dailyMost: 500, keptFrom: 340, waiting: null },
}
const waiting = (count: number, reason: (typeof EMAIL_WAIT_REASONS)[number], nextAt: string | null = null) => ({ ...BOX.queue!, waiting: { count, for: reason, oldestAt: NOW, nextAt } })
const account = (change: Partial<IntegrationAccount>): IntegrationAccount => ({ id: 'a1', companyId: null, provider: 'R2', code: 'x', label: 'x', mode: 'LIVE', status: 'ACTIVE', lastOkAt: NOW, lastErrorAt: null, lastError: null, ...change }) as IntegrationAccount
const COMPANIES = [{ id: 'c1', name: 'Seed A', country: 'IT' }, { id: 'c2', name: 'Seed B', country: 'FR' }]

const NAMESPACES = ['connections-home', 'admin-connections', 'admin', 'shell', 'ds-words', 'window-shell']
const draw = (view: ReactNode, locale: 'en' | 'it' = 'en') => renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, NAMESPACES) } as never, view)).replace(/<!-- -->/g, '')
const home = (model: Partial<HomeModel>, locale?: 'en' | 'it') =>
  draw(createElement(ConnectionsHomeView as ComponentType<{ model: HomeModel }>, { model: { view: 'connections', now: NOW, lines: [], mail: null, problem: null, notSent: 2, checking: false, busy: false, hrefOf: (view) => `?view=${view}`, ...model } }), locale)

describe('a door to the mail', () => {
  it('opens the page in plain words; only the capture address leads to the technician’s', () => {
    expect(['', '#mail', '#capture'].map((hash) => opensTechnician('connections', hash))).toEqual([false, false, true])
    expect(opensTechnician('technician', '#capture')).toBe(false)
  })
})

describe('the lines', () => {
  it('say what does not work, what to do until then, and the button that repairs it', () => {
    expect(mailLine(NONE)).toMatchObject({ tone: 'danger', state: 'notConnected', what: 'none', until: 'copy', act: 'connect' })
    expect(mailLine({ ...NONE, otherSender: true })).toMatchObject({ tone: 'success', what: 'nothingDomain', act: 'connect' })
    expect(mailLine(BOX)).toMatchObject({ tone: 'success', what: 'nothingLast', until: null, act: 'pause' })
    expect(mailLine({ ...BOX, status: 'PAUSED', queue: waiting(2, 'PAUSED') })).toMatchObject({ tone: 'warning', act: 'goOn', count: 2 })
    expect(mailLine({ ...BOX, status: 'STOPPED', mailbox: { ...BOX.mailbox!, problem: { code: 'WRONG_PASSWORD', since: NOW } }, queue: waiting(4, 'SIGN_IN') })).toMatchObject({ tone: 'danger', act: 'reconnect', problem: 'WRONG_PASSWORD', count: 4 })
    expect(mailLine({ ...BOX, queue: waiting(3, 'DAILY_LIMIT', NOW) })).toMatchObject({ state: 'works', tone: 'warning', what: 'waits', until: 'byItself', count: 3 })
    expect(mailLine({ ...BOX, status: 'RESTS', queue: waiting(3, 'DAILY_LIMIT') })).toMatchObject({ state: 'rests', what: 'rests', at: null })
    // Nobody answers: said once it lasted; before that some mails wait for minutes, and nothing says that the day is used up.
    const silent = { ...BOX, status: 'NO_ANSWER' as const, mailbox: { ...BOX.mailbox!, problem: { code: 'NOT_REACHED' as const, since: NOW } } }
    expect(mailLine({ ...silent, queue: waiting(2, 'NO_ANSWER') })).toMatchObject({ tone: 'danger', state: 'silent', what: 'silent', until: 'triesAgain', act: 'reconnect', count: 2 })
    expect(mailLine(silent)).toMatchObject({ what: 'silentNone' })
    expect(mailLine({ ...BOX, queue: waiting(1, 'NO_ANSWER') })).toMatchObject({ state: 'works', what: 'waitsSoon', until: 'byItself' })
    expect(mailLine({ ...BOX, mailbox: { ...BOX.mailbox!, problem: { code: 'MAIL_REFUSED', since: NOW } } })).toMatchObject({ tone: 'danger', state: 'refuses', what: 'refuses', until: 'lookThere' })
    // Nothing waits: no "0 mails wait".
    expect(mailLine({ ...BOX, status: 'PAUSED' })).toMatchObject({ what: 'pausedNone' })
    expect(mailLine({ ...BOX, status: 'RESTS' })).toMatchObject({ what: 'restsNone' })
  })

  it('say on the card that the day is nearly full before anything waits, with the button that raises it', () => {
    const day = (used: number, change: Partial<NonNullable<MailboxState['queue']>> = {}) => ({ ...BOX, queue: { used, papers: used, dailyLimit: 100, dailyMost: 500, keptFrom: 50, waiting: null, ...change } })
    expect([nearlyFull(day(39)), nearlyFull(day(40)), nearlyFull(day(40, { dailyLimit: 400, keptFrom: 50 })), nearlyFull(day(90, { dailyLimit: 500 }))]).toEqual([null, 200, 500, null])
    expect(nearlyFull({ ...day(45), canManage: false })).toBeNull()
    expect(nearlyFull(day(60, { papers: 30 }))).toBeNull() // thirty of them were codes: papers have their own number
    const card = (used: number, locale: 'en' | 'it' = 'en') => draw(createElement(MailCard, { model: { state: day(used), waited: null, now: NOW, busy: false } }), locale)
    for (const words of ['Your day of mails is nearly full: raise it', 'Raise to 200']) expect(card(40), words).toContain(words)
    expect(card(12)).not.toContain('nearly full')
    expect(card(40, 'it')).toContain('Alza a 200')
  })

  it('never say that the tax office or a carrier works while only a test is there; the tax office only in Italy', () => {
    const lines = (accounts: IntegrationAccount[]) => linesOf(NONE, accounts, COMPANIES).map((line) => [line.id, line.companies, line.state, line.act])
    expect(lines([account({ provider: 'SDI', companyId: 'c1', mode: 'FAKE' }), account({ provider: 'SENDCLOUD', companyId: 'c1', mode: 'FAKE' })])).toEqual([
      ['mail', null, 'notConnected', 'connect'],
      ['tax-off', 'Seed A', 'notConnected', 'howTax'],
      ['carrier-off', 'Seed A, Seed B', 'notConnected', 'howCarrier'],
    ])
    expect(lines([account({ provider: 'SENDCLOUD', companyId: 'c1' })]).slice(2)).toEqual([
      ['carrier-on', 'Seed A', 'works', 'look'],
      ['carrier-off', 'Seed B', 'notConnected', 'howCarrier'],
    ])
  })

  it('keep what the app looks after in one line, and name the one that does not work', () => {
    const own = (accounts: IntegrationAccount[]) => linesOf(null, accounts, []).find((line) => line.id === 'own')
    expect(own([account({}), account({ id: 'a2', provider: 'ECB' })])).toMatchObject({ tone: 'success', names: ['R2', 'ECB'], count: 2 })
    expect(own([account({}), account({ id: 'a2', provider: 'ECB', lastErrorAt: '2026-12-22T13:00:00.000Z' })])).toMatchObject({ tone: 'warning', names: ['ECB'], count: 1 })
    expect(own([])).toBeUndefined()
    expect(checkable([account({ mode: 'FAKE' }), account({ id: 'b', provider: 'SDI' }), account({ id: 'c', provider: 'MAILBOX' }), account({ id: 'd', provider: 'MAILBOX', status: 'PAUSED' })]).map((row) => row.id)).toEqual(['a1', 'c'])
  })

  it('are drawn in both languages, the tabs with their number, the technician one quiet link away', () => {
    const lines = linesOf(NONE, [account({})], COMPANIES)
    const en = home({ lines, mail: NONE })
    for (const words of ['Connect your mailbox…', 'You copy each link and paper, and send it yourself', 'Mails that did not go', 'How to…', 'For a technician', 'File store']) expect(en, words).toContain(words)
    expect(en.replace(/<[^>]*>/g, ' ')).not.toMatch(/SMTP|HTTP|region|connections-home|line\.mail/i)
    expect(home({ lines, mail: NONE }, 'it')).toContain('Collega la tua casella…')
    // Who may not connect reads who can: no dead button.
    const reader = home({ lines, mail: { ...NONE, canManage: false } })
    expect(reader).toContain('Ask the Owner or an administrator')
    expect(reader).not.toContain('Connect your mailbox…')
    expect(home({ lines: linesOf(BOX, [], []), mail: { ...BOX, mode: 'FAKE' } })).toContain('Practice: nothing leaves')
    expect(home({ lines: linesOf(BOX, [], []), mail: { ...BOX, mode: 'SANDBOX' } })).toContain('Test server: mails go only to the mailbox itself')
    expect(home({ lines: linesOf(BOX, [], []), mail: BOX })).not.toMatch(/Practice|Test server/)
  })

  it('keeps the page of before behind its own address', () => {
    expect([viewOf(null), viewOf('technician'), viewOf('not-sent'), viewOf('nonsense')]).toEqual(['connections', 'technician', 'not-sent', 'connections'])
  })
})

describe('the window', () => {
  const model: MailboxWindowModel = { draft: { ...EMPTY_DRAFT, address: 'orders@seed-a.example', password: 'abcd efgh ijkl mnop' }, again: false, only: null, connected: null, works: false, waiting: 0, mode: 'LIVE', wrong: {}, help: false, asksCode: false, code: '', codeProblem: null, problem: null, refused: null, busy: false, done: null, now: NOW, waited: 0, asksReturned: false }
  const window = (change: Partial<MailboxWindowModel>, locale?: 'en' | 'it') => draw(createElement(MailboxWindow as ComponentType<{ model: MailboxWindowModel }>, { model: { ...model, ...change } }), locale)

  it('asks two things for Gmail and two more for another service', () => {
    expect(draftProblems(EMPTY_DRAFT)).toEqual({ address: 'address', password: 'password' })
    expect(draftProblems(model.draft)).toEqual({})
    expect(draftProblems({ ...model.draft, service: 'OTHER' })).toEqual({ host: 'host' })
    expect(draftProblems({ ...model.draft, service: 'OTHER', host: 'mail.seed-a.example' })).toEqual({})
    expect([passwordHint(model.draft), passwordHint({ ...model.draft, password: 'Summer2026!' }), passwordHint({ ...model.draft, service: 'OTHER', password: 'Summer2026!' })]).toEqual([null, 'length', null])
    const gmail = window({})
    // The address, the password, and the tick for mails that came back.
    expect(gmail.match(/<input(?![^>]*hidden)/g)).toHaveLength(3)
    expect(gmail).toContain('type="password"')
    expect(gmail).not.toContain('Mail server')
    expect(gmail).toContain('Use a mailbox that only you open. Who can read it can sign in as your people and customers.')
    expect(window({ draft: { ...model.draft, service: 'OTHER' } })).toContain('Mail server for sending')
  })

  it('takes a new password for the same mailbox alone, and says that what waits goes on', () => {
    const key = { only: 'KEY' as const, again: true, connected: 'orders@seed-a.example' }
    const asks = window({ ...key, waiting: 3 })
    for (const words of ['New password for your mailbox', 'orders@seed-a.example', '3 mails wait: they go with the new password.']) expect(asks, words).toContain(words)
    expect(asks.match(/<input(?![^>]*hidden)/g)).toHaveLength(1)
    expect(asks).not.toContain('Which mailbox?')
    expect(window({ ...key, works: true })).toContain('Until the new password works, the old one is used.')
    expect(window(key)).toContain('Mail goes again when the new password works.') // stopped: the old one is wrong
    expect(window({ ...key, waiting: 3 }, 'it')).toContain('3 email aspettano: partono con la nuova password.')
    // The old one still opens the mailbox at Google: said when the new one works.
    const done = { test: { to: 'olga@seed-a.example', at: NOW }, problem: null, gone: 3, state: BOX }
    expect(window({ ...key, done })).toContain('Now delete the old password at Google')
    expect(window({ ...key, done, draft: { ...model.draft, service: 'OTHER' } })).not.toContain('delete the old password') // there it was changed, not added
  })

  it('says before the press that what waits does not go from another address', () => {
    const typed = (address: string, waiting = 2) => window({ connected: 'orders@seed-a.example', waiting, draft: { ...model.draft, address } })
    expect(typed('sales@seed-a.example')).toContain('2 mails wait for orders@seed-a.example')
    for (const [address, waiting] of [['Orders@seed-a.example', 2], ['sales@', 2], ['', 2], ['sales@seed-a.example', 0]] as const) expect(typed(address, waiting), address).not.toContain('wait for orders@')
  })

  it('shows the three steps when asked, and the code only when the last one no longer holds', () => {
    expect(window({})).not.toContain('Make the password')
    const help = window({ help: true })
    for (const words of ['Switch 2-Step on', 'Make the password', 'Copy the 16 letters', 'myaccount.google.com/apppasswords']) expect(help, words).toContain(words)
    expect(window({})).not.toContain('6-digit code')
    expect(window({ asksCode: true })).toContain('6-digit code')
  })

  it('says every answer of the mail service in words, with what to do, in both languages', () => {
    for (const locale of ['en', 'it'] as const) {
      for (const problem of MAILBOX_PROBLEMS) {
        const drawn = window({ problem }, locale)
        expect(drawn, problem).not.toMatch(new RegExp(`problem\\.${problem}|${problem}`))
      }
    }
    expect(window({ problem: 'WRONG_PASSWORD' })).toContain('Google says: the password is wrong')
  })

  it('says that the test mail went and forgets nothing that waited; it never draws the key', () => {
    const done = window({ done: { test: { to: 'olga@seed-a.example', at: NOW }, problem: null, gone: 1, state: BOX }, waited: 3 })
    for (const words of ['Mail works', 'olga@seed-a.example', '1 mail waited. It leaves now.', 'Look at the 3…', 'Answers come to the same mailbox']) expect(done, words).toContain(words)
    expect(done).not.toContain('abcd efgh')
  })
})

describe('mails that came back', () => {
  const card = (returned: Partial<NonNullable<MailboxState['mailbox']>['returned']>, more: Partial<MailboxState> = {}, locale?: 'en' | 'it') => draw(createElement(MailCard, { model: { state: { ...BOX, ...more, mailbox: { ...BOX.mailbox!, returned: { ...BOX.mailbox!.returned, ...returned } } }, waited: null, now: NOW, busy: false } }), locale)

  it('the card says what the app looks for and what it never reads, when it looked, and the one press that ends it', () => {
    for (const words of ['The app looks for mails that came back', 'Came back in 30 days: 2', 'Only letters that say “this mail did not arrive”. It reads no other letter.', 'Switch off']) expect(card({}), words).toContain(words)
    expect(card({ lookedAt: null })).toContain('It looks when a mail has gone')
    expect(card({}, {}, 'it')).toContain('Non legge nessun’altra lettera.')
    // Who may not keep the connections reads it and has no button.
    expect(card({}, { canManage: false })).not.toContain('Switch off')
  })

  it('off, and a password that does not open the reading door: nobody is left to believe that somebody looks', () => {
    for (const words of ['Nobody sees mails that come back', 'Let the app look…']) expect(card({ on: false }), words).toContain(words)
    for (const words of ['The app cannot look for mails that came back', 'Mails still leave.', 'Try again…']) expect(card({ problem: 'WRONG_PASSWORD' }), words).toContain(words)
    // The mail service said no, and nothing about the password.
    expect(card({ problem: 'NOT_NOW' })).toContain('The mail service said no three times. Mails still leave.')
    expect(card({ problem: 'NOT_NOW' })).not.toContain('with this password')
    const outlook = card({ possible: false, on: false })
    expect(outlook).toContain('We cannot see mails that come back; look into this mailbox.')
    expect(outlook).not.toContain('Let the app look')
  })

  it('the window says everything before the press', () => {
    const window = (locale?: 'en' | 'it') => draw(createElement(ReturnedWindow, { model: { address: 'orders@seed-a.example', asksCode: true, code: '', codeProblem: null, refused: null, busy: false } }), locale)
    for (const words of ['Let the app look for mails that came back?', 'It reads no other letter. It never deletes, moves or answers one', 'Nothing else is kept.', 'Google has no smaller key', 'Your 6-digit code', 'Switch on']) expect(window(), words).toContain(words)
    expect(window('it')).toContain('Non legge nessun’altra lettera.')
  })

  it('is asked at "Connect your mailbox" where the app can look, never ticked by us, and never beside another mail service or with a new password', () => {
    const model: MailboxWindowModel = { draft: { ...EMPTY_DRAFT, address: 'orders@seed-a.example' }, again: false, only: null, connected: null, works: false, waiting: 0, mode: 'LIVE', wrong: {}, help: false, asksCode: false, code: '', codeProblem: null, problem: null, refused: null, busy: false, done: null, now: NOW, waited: 0, asksReturned: false }
    const window = (change: Partial<MailboxWindowModel>) => draw(createElement(MailboxWindow as ComponentType<{ model: MailboxWindowModel }>, { model: { ...model, ...change } }))
    expect(window({})).toContain('Look for mails that came back')
    expect(window({})).not.toMatch(/type="checkbox"[^>]*checked/)
    expect(window({})).toContain('It reads no other letter. One press switches it off.')
    // Ticked by the person: everything it reads, and that the key could open more.
    const ticked = window({ draft: { ...model.draft, returned: true } })
    for (const words of ['It takes from them: which of our mails', 'It never deletes, moves or answers one', 'An address is blocked only when Google itself says that it is wrong.', 'the app password could open the whole mailbox']) expect(ticked, words).toContain(words)
    for (const change of [{ draft: { ...model.draft, service: 'OUTLOOK' as const } }, { draft: { ...model.draft, service: 'OTHER' as const } }, { only: 'KEY' as const }]) expect(window(change)).not.toContain('Look for mails that came back')
    expect(window({ mode: 'FAKE', draft: { ...model.draft, service: 'OTHER' } })).toContain('Look for mails that came back')
  })

  it('is asked once more when the mailbox works, with one press; and then the window says that the app looks', () => {
    const model: MailboxWindowModel = { draft: { ...EMPTY_DRAFT, address: 'orders@seed-a.example' }, again: false, only: null, connected: null, works: true, waiting: 0, mode: 'LIVE', wrong: {}, help: false, asksCode: false, code: '', codeProblem: null, problem: null, refused: null, busy: false, done: null, now: NOW, waited: 0, asksReturned: true }
    const done = (on: boolean, asksReturned = true, locale?: 'en' | 'it') => draw(createElement(MailboxWindow as ComponentType<{ model: MailboxWindowModel }>, { model: { ...model, asksReturned, done: { test: { to: 'olga@seed-a.example', at: NOW }, problem: null, gone: 0, state: { ...BOX, mailbox: { ...BOX.mailbox!, returned: { ...BOX.mailbox!.returned, on } } } } } }), locale)
    for (const words of ['Do you want to hear when a mail did not arrive?', 'the app password could open the whole mailbox', 'Yes, look for these letters only']) expect(done(false), words).toContain(words)
    expect(done(false, true, 'it')).toContain('Sì, cerca solo queste lettere')
    expect(done(true)).toContain('The app looks for mails that came back.')
    expect(done(true)).not.toContain('Yes, look for these letters only')
    expect(done(false, false)).not.toContain('Do you want to hear')
  })
})

describe('a mail that waits, and pausing', () => {
  const words = (view: ReactNode) => (['en', 'it'] as const).map((locale) => draw(view, locale))
  it('says before the press that a stopped mail never leaves, and that nothing leaves while mail is paused', () => {
    const mail = { id: 'x1', to: ['ada@customer.example'] } as unknown as NotGoneMail
    const [stop, ferma] = words(createElement(StopWindow, { mail, busy: false, refused: null }))
    for (const said of ['Do not send this mail?', 'It never leaves.', 'ada@customer.example']) expect(stop, said).toContain(said)
    expect(ferma).toContain('Non mandare questa email?')
    const [pause, pausa] = words(createElement(PauseWindow, { model: { address: 'orders@seed-a.example', asksCode: true, code: '', codeProblem: null, refused: null, busy: false } }))
    for (const said of ['Pause mail?', 'at most 3 days', '6-digit code']) expect(pause, said).toContain(said)
    expect(pausa).toContain('Mettere in pausa la posta?')
  })
})

describe('what the app refuses', () => {
  it('is said in the words of the page, in both languages, for every code', () => {
    const Says = ({ say }: { say: string }) => useT('connections-home')(say)
    for (const locale of ['en', 'it'] as const) for (const code of Object.keys(MAIL_REFUSALS)) expect(draw(createElement(Says, { say: refusalKey([`refusal/${code}`])! }), locale), `${locale} ${code}`).not.toContain('refusal.')
    expect(refusalKey(['body/x', 'refusal/PAUSED'])).toBe('refusal.PAUSED')
    expect(refusalKey(['refusal/SOMETHING_NEW'])).toBeNull()
  })
})

describe('a mail that did not go', () => {
  const mail = { id: 'm', companyId: 'c1', kind: 'SIGN_IN', templateKey: 'auth.invitation', record: null, to: ['p0@example.com'], at: NOW, status: 'FAILED', code: 'BLOCKED_ADDRESS', waitingFor: null, mayStop: false, subject: null, moved: [], anew: false } as unknown as NotGoneMail
  const list = (again: NotGoneMail['again']) => draw(createElement(NotSentList, { model: { mails: [{ ...mail, again }], more: false, problem: null, prefix: '/w/A', blockedHref: '?view=blocked', now: NOW, busy: null } }))
  it('tells two waiting mails to one person apart, and offers "Do not send" on each', () => {
    const waits = (subject: string) => ({ ...mail, id: subject, kind: 'RECORD' as const, templateKey: 'thread.message', status: 'QUEUED' as const, code: null, waitingFor: 'DAILY_LIMIT' as const, again: null, mayStop: true, subject })
    const drawn = draw(createElement(NotSentList, { model: { mails: [waits('Your prices'), waits('Your labels')] as NotGoneMail[], more: false, problem: null, prefix: '/w/A', blockedHref: '?view=blocked', now: NOW, busy: null } }))
    for (const words of ['Your prices', 'Your labels']) expect(drawn, words).toContain(words)
    expect(drawn.match(/Do not send…/g)!.length).toBeGreaterThanOrEqual(2)
  })
  it('shows both addresses of a person who has another one now, before it is sent again', () => {
    const moved = { ...mail, code: 'ADDRESS_CHANGED', again: 'SEND', subject: 'Your prices', moved: [{ from: 'ana@seed-b.example', to: 'anna@seed-b.example' }] } as NotGoneMail
    expect(draw(createElement(NotSentList, { model: { mails: [moved], more: false, problem: null, prefix: '/w/A', blockedHref: '?view=blocked', now: NOW, busy: null } }))).toContain('Send to the new address…')
    const asked = draw(createElement(MovedWindow, { mail: moved, busy: false }))
    for (const words of ['The address changed from ana@seed-b.example to anna@seed-b.example.', 'Send to the new one']) expect(asked, words).toContain(words)
    expect(draw(createElement(MovedWindow, { mail: moved, busy: false }), 'it')).toContain('L’indirizzo è cambiato da ana@seed-b.example a anna@seed-b.example.')
  })
  it('offers a new link; while the address is blocked, first the blocked addresses: nothing that would fail again', () => {
    expect(list('NEW_LINK')).toContain('Send a new link')
    const blocked = list('UNBLOCK')
    expect(blocked).toContain('href="?view=blocked"')
    expect(blocked).not.toContain('Send a new link')
  })
})

describe('what waited', () => {
  const waited: Waited = {
    people: ['Vera Volta', 'Lars Apex', 'Sara Sales', 'Nina New'].map((name, index) => ({ invitationId: `i${index}`, userId: `u${index}`, kind: 'OFFICE', name, email: `p${index}@example.com`, party: null, since: NOW, until: NOW, blocked: false })),
    ended: 2,
    papers: [
      { kind: 'CONFIRMATION', id: 'o1', version: 2, number: 'SEED-SO-0107', party: 'Seed Racing', to: 'anna@example.com', since: NOW, newLink: false, blocked: false },
      { kind: 'CONFIRMATION', id: 'o2', version: 1, number: 'SEED-SO-0108', party: 'Apex', to: null, since: NOW, newLink: false, blocked: false },
      { kind: 'QUOTE', id: 'q1', version: 4, number: 'SEED-QT-0003', party: 'Seed Racing', to: 'anna@example.com', since: NOW, newLink: true, blocked: false },
    ],
  }
  it('ticks the links and never a paper; what has no address is not counted', () => {
    expect(tickedAtFirst(waited)).toEqual(['i0', 'i1', 'i2', 'i3'])
    expect([waitedCount(waited), waitedCount(null)]).toEqual([6, 0])
    expect(firstNames(['a', 'b', 'c', 'd'])).toEqual({ shown: 'a, b, c', rest: 1 })
  })
  it('shows whom no mail reaches with the reason, never ticked and never counted', () => {
    const some: Waited = { ...waited, people: waited.people.map((person, index) => ({ ...person, blocked: index === 0 })), papers: waited.papers.map((paper) => ({ ...paper, blocked: paper.to !== null })) }
    expect(tickedAtFirst(some)).toEqual(['i1', 'i2', 'i3'])
    expect(waitedCount(some)).toBe(3)
    const drawn = draw(createElement(WaitedWindow, { model: { waited: some, ticked: new Set(tickedAtFirst(some)), asksCode: false, code: '', codeProblem: null, refused: null, busy: false, gone: null } }))
    for (const words of ['Send 3', 'p0@example.com: no mail goes there, it is blocked', 'anna@example.com: no mail goes there']) expect(drawn, words).toContain(words)
  })
  it('sends each paper by the command of its own area; an invoice has its place as soon as one is listed', async () => {
    const asked: [string, unknown][] = []
    const api = (answer: unknown) => ({ post: async (path: string, options: { body: unknown }) => (asked.push([path, options.body]), answer) }) as never
    const paper = (kind: WaitedPaper['kind']): WaitedPaper => ({ ...waited.papers[0]!, kind, id: 'r1', version: 7 })
    expect([await sendPaper(api({ outboundId: 'm' }), paper('CONFIRMATION')), await sendPaper(api({ emailId: 'm', to: [] }), paper('INVOICE'))]).toEqual([true, true])
    expect([await sendPaper(api({ delivery: 'sent' }), paper('QUOTE')), await sendPaper(api({ delivery: 'failed' }), paper('PURCHASE_ORDER')), await sendPaper(api({ delivery: null }), paper('QUOTE'))]).toEqual([true, false, false])
    expect(asked.map(([path, body]) => [path, body])).toEqual([['/sales/orders/r1/confirmation/send', {}], ['/invoicing/invoices/r1/mail', {}], ['/sales/quotes/r1/send-link', { version: 7 }], ['/purchasing/orders/r1/send-link', { version: 7 }], ['/sales/quotes/r1/send-link', { version: 7 }]])
    const drawn = (papers: Waited['papers']) => draw(createElement(WaitedWindow, { model: { waited: { ...waited, papers }, ticked: new Set<string>(), asksCode: false, code: '', codeProblem: null, refused: null, busy: false, gone: null } }))
    expect(drawn(waited.papers)).not.toContain('Invoices')
    expect(drawn([{ ...paper('INVOICE'), number: 'SEED-FT-0009' }])).toContain('Invoices')
  })
  it('keeps the code that goes with a mailed invitation, and says it once, to be told by voice', async () => {
    const api = (answer: unknown) => ({ post: async () => answer }) as never
    const codes: string[] = []
    const office = waited.people.find((person) => person.kind === 'OFFICE')!
    expect([await sendPerson(api({ delivery: 'sent', code: '482915' }), office, (code) => codes.push(code)), await sendPerson(api({ delivery: 'sent' }), office, (code) => codes.push(code))]).toEqual([true, true])
    expect(codes).toEqual(['482915'])
    const shown = draw(createElement(CodesWindow, { codes: [{ name: 'Vera Volta', code: '482915' }, { name: 'Lars Apex', code: '100200' }] }))
    for (const words of ['Tell each person their code', 'Vera Volta', '482915', '100200', 'by voice, not by mail']) expect(shown, words).toContain(words)
    expect(draw(createElement(CodesWindow, { codes: [{ name: 'Vera Volta', code: '482915' }] }), 'it')).toContain('Di’ a questa persona il suo codice')
  })
  it('says before the press that a link given by hand stops, and what is not sent from here', () => {
    const drawn = draw(createElement(WaitedWindow, { model: { waited, ticked: new Set(tickedAtFirst(waited)), asksCode: false, code: '', codeProblem: null, refused: null, busy: false, gone: null } }))
    for (const words of ['Send 4', 'One you gave by hand stops', 'Order confirmations', 'SEED-SO-0107 · Seed Racing', 'Quotes', 'SEED-QT-0003 · Seed Racing', '2 invitations ended meanwhile', 'Nothing goes by itself']) expect(drawn, words).toContain(words)
    // Only a confirmation: no link moves, so nothing is said of one.
    expect(draw(createElement(WaitedWindow, { model: { waited, ticked: new Set(['o1']), asksCode: false, code: '', codeProblem: null, refused: null, busy: false, gone: null } }))).not.toContain('One you gave by hand stops')
    const card = draw(createElement(MailCard, { model: { state: BOX, waited, now: NOW, busy: false } }))
    for (const words of ['Vera Volta, Lars Apex, Sara Sales and 3 more', '12 of 400 mails in 24 hours', '60 of them are kept for invitations', 'the app does not read it']) expect(card, words).toContain(words)
  })
})

describe('the words', () => {
  it('has one for every reason a mail did not go or waits', () => {
    const Says = ({ say }: { say: string }) => useT('connections-home')(say)
    const t = (say: string) => draw(createElement(Says, { say }))
    for (const code of EMAIL_FAILURE_CODES) expect(t(`why.${whyKey({ status: 'FAILED', code, waitingFor: null, back: null, blocked: false })}`), code).not.toContain('why.')
    for (const reason of EMAIL_WAIT_REASONS) expect(t(`why.${whyKey({ status: 'QUEUED', code: null, waitingFor: reason, back: null, blocked: false })}`), reason).not.toContain('why.')
    for (const back of RETURN_REASONS) expect(t(`why.${whyKey({ status: back === 'WRONG_ADDRESS' ? 'BOUNCED' : 'SENT', code: null, waitingFor: null, back, blocked: true })}`), back).toContain('It came back')
    // Another mail server said it: nothing says "blocked" that is not.
    expect(t(`why.${whyKey({ status: 'BOUNCED', code: null, waitingFor: null, back: 'WRONG_ADDRESS', blocked: false })}`)).toContain('It is not blocked. Ask them.')
    expect([whyKey({ status: 'COMPLAINED', code: null, waitingFor: null, back: 'WRONG_ADDRESS', blocked: true }), whyKey({ status: 'FAILED', code: null, waitingFor: null, back: null, blocked: false })]).toEqual(['complained', 'unknown'])
  })

  it('says in every window that sends from whose address it goes, or that it does not go and what to do', () => {
    const line = (value: MailNow | null) => draw(createElement(MailNowProvider, { value, children: createElement(MailNowLine) } as never))
    const on: MailNow = { ready: true, from: 'orders@seed-a.example', ownMailbox: true, because: null, canConnect: true, href: '/w/a/admin/connections' }
    expect(line(on)).toContain('Goes from orders@seed-a.example. Answers come to the same mailbox.')
    // In the chat of a customer that all companies share: in whose name it goes, and who may write it, before the press.
    const B = { name: 'Seed B', from: 'orders@seed-a.example', mayWrite: true, who: [], answers: true }
    const chat = (mail: MailOf | null, locale?: 'en' | 'it') => draw(createElement(MailNowProvider, { value: on, children: createElement(MailNowLine, { hand: 'message', mail }) } as never), locale)
    expect(chat(null)).toBe(line(on))
    expect(chat({ ...B, answers: false })).toBe(line(on))
    expect(chat(B)).toContain('Goes from orders@seed-a.example. Answers come to the same mailbox. It goes on in the name of Seed B.')
    expect(chat({ ...B, from: 'post@seed-b.example' }, 'it')).toContain('Continua a nome di Seed B.')
    // That company has no address yet: never this page's address beside its name.
    const none = chat({ ...B, from: null })
    for (const words of ['Seed B has no mail address yet: it is not sent', 'See Connections']) expect(none, words).toContain(words)
    expect(none).not.toContain('orders@seed-a.example')
    expect(chat({ ...B, from: null }, 'it')).toContain('Seed B non ha ancora un indirizzo email: non parte')
    const no = chat({ ...B, mayWrite: false, who: ['Olga Owner', 'Sara Sales'] })
    for (const words of ['Your role may not send mail for Seed B', 'Who may: Olga Owner, Sara Sales.', 'because the first mail came from there']) expect(no, words).toContain(words)
    expect(chat({ ...B, mayWrite: false, answers: false })).toContain('Ask the Owner. Or open the customer under a company where you may.')
    const off = line({ ...on, ready: false, from: null, ownMailbox: false, because: 'NOT_CONNECTED' })
    for (const words of ['it is not sent', 'Copy the link, or send it with WhatsApp.', 'Connect your mailbox', '/w/a/admin/connections']) expect(off, words).toContain(words)
    expect(line({ ...on, ready: false, from: null, because: 'STOPPED', canConnect: false })).toContain('The Owner or an administrator can connect the mailbox.')
    expect(line(null)).toBe('')
  })
})
