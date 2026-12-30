import { saidAlways, DomainError } from '../core/errors'
import { addressDomain, domainOf, isAddress, normalizeAddress } from './rules'

/**
 * The factory's own mailbox as its mail service (a mail address and an app password, over SMTP), pure: which services a person
 * can choose, where each one answers, what its answers mean in plain codes, and how many mails may still go today. The API's
 * platform/email-out/mailbox applies these rules; the provider is MAILBOX (ports/provider), beside SES.
 *
 * One mailbox for a factory (a tenant), for all its companies. Mails carry the company's name and the mailbox's address, and an
 * answer comes back to that mailbox: a record's reply address (`r-<token>@<reply domain>`) needs a domain of our own, which a
 * mailbox has not. So its identities keep OWN_MAILBOX_REPLY_DOMAIN, a reserved name (RFC 2606) no mail can ever be sent to.
 */

export const OWN_MAILBOX_REPLY_DOMAIN = 'own-mailbox.invalid'
/** The one mailbox account's code in a tenant. */
export const MAILBOX_CODE = 'mailbox'

export const MAILBOX_SERVICES = ['GMAIL', 'OUTLOOK', 'OTHER'] as const
export type MailboxService = (typeof MAILBOX_SERVICES)[number]

/** 465: encrypted from the first byte. 587: STARTTLS, and nothing is said before it is encrypted. No other port. */
export const MAILBOX_PORTS = [465, 587] as const
export type MailboxPort = (typeof MAILBOX_PORTS)[number]

export interface MailboxServer {
  readonly host: string
  readonly port: MailboxPort
}

/** Where the known services take mail; OTHER is typed by the person. */
export const MAILBOX_SERVERS: Readonly<Record<Exclude<MailboxService, 'OTHER'>, MailboxServer>> = Object.freeze({
  GMAIL: { host: 'smtp.gmail.com', port: 465 },
  OUTLOOK: { host: 'smtp.office365.com', port: 587 },
})

/** The server of a choice, or null when the typed host is not a public server name (an IP address never is). */
export function mailboxServerOf(service: MailboxService, typed: { readonly host?: string | null | undefined; readonly port?: number | null | undefined } = {}): MailboxServer | null {
  if (service !== 'OTHER') return MAILBOX_SERVERS[service]
  const host = domainOf(typed.host ?? '')
  const port = MAILBOX_PORTS.find((entry) => entry === (typed.port ?? 465))
  return host && port ? { host, port } : null
}

/**
 * The ports to try, one after the other, when a mailbox is connected: some internet providers close one of the two on the way. Both
 * work at Google and at most services; Microsoft answers on 587 only.
 */
export function portsToTry(service: MailboxService, first: MailboxPort): readonly MailboxPort[] {
  return service === 'OUTLOOK' ? [first] : [first, ...MAILBOX_PORTS.filter((port) => port !== first)]
}

/** The mailbox's address as stored, or null when it is not one. */
export function mailboxAddressOf(value: string): string | null {
  const address = normalizeAddress(value)
  return isAddress(address) ? address : null
}

export const MAX_MAILBOX_PASSWORD = 256
/** The letters of a Google app password; Google shows them in four groups. */
export const APP_PASSWORD_LENGTH = 16

/**
 * The password as the service wants it: Google shows an app password in groups with blanks between them, which are not part of
 * it. Other services get it as typed, without blanks at its ends. Null: empty, too long, or with a control character.
 */
export function mailboxPasswordOf(service: MailboxService, typed: string): string | null {
  const value = service === 'GMAIL' ? typed.replace(/\s+/g, '') : typed.trim()
  if (value.length === 0 || value.length > MAX_MAILBOX_PASSWORD || /[\u0000-\u001f\u007f]/.test(value)) return null
  return value
}

/** Does it look like an app password of Google (16 letters)? Only for a hint beside the field, never a refusal. */
export const looksLikeAppPassword = (typed: string): boolean => /^[a-z]{16}$/i.test(typed.replace(/\s+/g, ''))

/**
 * What a mail service said, in codes a page has words for.
 *   sign-in   KEY_LOST (our own: the kept key cannot be opened any more) · WRONG_PASSWORD · NEEDS_APP_PASSWORD (the normal password was typed) · SIGN_IN_BLOCKED (sign in once in a browser)
 *             · PASSWORDS_OFF (this service lets no app in with a password)
 *   wait      TOO_MANY_TRIES · DAILY_LIMIT
 *   road      NO_SUCH_SERVER · NOT_REACHED (the port is closed on the way, or nobody answers) · NOT_SAFE (its certificate is not
 *             good, or it does not encrypt: nothing was said to it)
 *   the mail  TOO_FAST (it closed the line in the middle of a mail: too many at once, so the whole mailbox rests some minutes) · NOT_NOW (it does not take THIS mail now, by its own word "later": only this one waits) · ADDRESS_REFUSED · TOO_BIG · MAIL_REFUSED · NOT_SURE (the whole mail was given and no answer came: it may have gone)
 */
export const MAILBOX_PROBLEMS = [
  'KEY_LOST',
  'WRONG_PASSWORD',
  'NEEDS_APP_PASSWORD',
  'SIGN_IN_BLOCKED',
  'PASSWORDS_OFF',
  'TOO_MANY_TRIES',
  'DAILY_LIMIT',
  'NO_SUCH_SERVER',
  'NOT_REACHED',
  'NOT_SAFE',
  'TOO_FAST',
  'NOT_NOW',
  'ADDRESS_REFUSED',
  'TOO_BIG',
  'MAIL_REFUSED',
  'NOT_SURE',
  'OTHER',
] as const
export type MailboxProblem = (typeof MAILBOX_PROBLEMS)[number]

/** Nothing goes until a person puts it right: the key is no longer taken. */
const SIGN_IN: ReadonlySet<string> = new Set<MailboxProblem>(['KEY_LOST', 'WRONG_PASSWORD', 'NEEDS_APP_PASSWORD', 'SIGN_IN_BLOCKED', 'PASSWORDS_OFF'])
export const isSignInProblem = (problem: string | null | undefined): boolean => SIGN_IN.has(problem ?? '')
/**
 * Nobody is there to take a mail, or it is too busy: nothing is wrong with the mail or the key. Kept mails wait and one of them is tried
 * again every few minutes; when it lasts, the mailbox is said not to answer.
 */
const NO_ANSWER: ReadonlySet<string> = new Set<MailboxProblem>(['TOO_MANY_TRIES', 'NOT_REACHED', 'NO_SUCH_SERVER', 'NOT_SAFE'])
export const isNoAnswerProblem = (problem: string | null | undefined): boolean => NO_ANSWER.has(problem ?? '')
/** The service let us in and did not take the mail (for good, or not now). One such mail says little; several in a row, and none taken, that it takes none. */
export const isNotTakenProblem = (problem: string | null | undefined): boolean => problem === 'MAIL_REFUSED' || problem === 'OTHER' || problem === 'NOT_NOW' || problem === 'TOO_FAST'
/** After so many different mails it did not take, it is said. */
export const NOT_TAKEN_SAID = 3
/** The same mail may be tried again a little later, by itself. */
export const isPassingProblem = (problem: string | null | undefined): boolean => problem === 'NOT_NOW' || problem === 'TOO_FAST' || (NO_ANSWER.has(problem ?? '') && problem !== 'NOT_SAFE')
/** A mail its service would not take now is tried again after this long (a server that greets a stranger with "later" wants some minutes). */
export const NOT_NOW_REST_MS = 15 * 60_000
/** How long after a try without an answer nothing else is tried (every mail would wait for the same silence). */
export const NO_ANSWER_REST_MS = 4 * 60_000
/** From here on it is no hiccup: the bell rings, and every window says that no mail goes. */
export const NO_ANSWER_SAID_MS = 10 * 60_000

/** Where in the conversation an answer came. */
export type SmtpPhase = 'greeting' | 'sign_in' | 'address' | 'mail'

/** What a refusal of the mail service means (RFC 3463 codes first; then the words Google and Microsoft use). */
export function mailboxProblemOf(answer: { readonly phase: SmtpPhase; readonly code: number; readonly enhanced: string | null; readonly text: string }): MailboxProblem {
  const { phase, code, enhanced } = answer
  const text = answer.text.toLowerCase()
  if (enhanced === '5.4.5' || /daily (user )?sending (limit|quota)|sending limit exceeded|exceeded.*recipients.*(day|24)/.test(text)) return 'DAILY_LIMIT'
  if (phase === 'sign_in') {
    if (code === 454 || code === 421 || /too many (login|bad) /.test(text)) return 'TOO_MANY_TRIES'
    if (/application-specific password/.test(text) || (code === 534 && enhanced === '5.7.9')) return 'NEEDS_APP_PASSWORD'
    if (enhanced === '5.7.139' || /basic authentication is disabled|smtpclientauthentication is disabled/.test(text)) return 'PASSWORDS_OFF'
    if (enhanced === '5.7.14' || /web browser|webbrowser/.test(text)) return 'SIGN_IN_BLOCKED'
    if (code === 535 || code === 534 || code === 530) return 'WRONG_PASSWORD'
    return code >= 500 ? 'WRONG_PASSWORD' : 'TOO_MANY_TRIES'
  }
  // "Later", before a mail was begun: the mailbox is not served now. About one address or one mail: only that one waits. 421 closes the line
  // (RFC 5321): in the middle of a mail it is about how fast the mailbox sends, so the others rest a little too.
  if (code === 421 && phase !== 'greeting') return 'TOO_FAST'
  if (code === 421 || code === 450 || code === 451 || code === 454) return phase === 'greeting' ? 'TOO_MANY_TRIES' : 'NOT_NOW'
  if (code === 552 || enhanced === '5.3.4' || enhanced === '5.2.3') return 'TOO_BIG'
  if (phase === 'address') return code >= 500 || code === 452 ? 'ADDRESS_REFUSED' : 'OTHER'
  if (phase === 'mail') return code >= 500 ? 'MAIL_REFUSED' : 'OTHER'
  return 'OTHER'
}

// ---- how many mails a day ---------------------------------------------------------------------------------------------------

/**
 * A normal mailbox sends some hundred mails a day (Google: 500 for a normal address, 2,000 for a company one, in any 24 hours;
 * over it nothing goes for up to a day). Ours starts careful — a new sender that writes to many people at once is soon stopped, and
 * people send from the same mailbox by hand too — and a person raises it, up to what the service itself allows.
 */
export const DEFAULT_DAILY_LIMIT = 100
export const MIN_DAILY_LIMIT = 20
export const MAX_DAILY_LIMIT = 10_000

/** Google's own free addresses; every other address at Google is a company's (Workspace). */
const FREE_GOOGLE: ReadonlySet<string> = new Set(['gmail.com', 'googlemail.com'])
const isCompanyGoogle = (service: MailboxService, address: string): boolean => service === 'GMAIL' && !FREE_GOOGLE.has(addressDomain(address))
/** The mails in 24 hours a new mailbox starts with. */
export const startLimitOf = (service: MailboxService, address: string): number => (isCompanyGoogle(service, address) ? 500 : DEFAULT_DAILY_LIMIT)
/** The most its service lets go; where nobody can know it, our own highest number. */
export const mostLimitOf = (service: MailboxService, address: string): number => (service !== 'GMAIL' ? MAX_DAILY_LIMIT : isCompanyGoogle(service, address) ? 2_000 : 500)
export const DAY_WINDOW_MS = 24 * 3_600_000
/** After the service itself said "enough for today": how long nothing is tried. */
export const LIMIT_REST_MS = 60 * 60_000
/** A mail older than this is not sent again as it was: it is written new. */
export const MAX_AGAIN_AGE_MS = 30 * DAY_WINDOW_MS
/** A mail that leaves later than this after it was written is asked again whether it is still true. */
export const ASK_AGAIN_AFTER_MS = 10 * 60_000
/** A mail waits at most this long for the mailbox; then it did not go, and a person decides. */
export const MAX_WAIT_MS = 3 * DAY_WINDOW_MS

/**
 * Who goes first: FIRST what somebody waits for at a door (an invitation, a sign-in link the office sent) and an alarm (the factory's own bank account changed); PUBLIC the same, asked for by anybody without a
 * login (a sign-in code, a forgotten password, a link that ran out); LINKS a mail that cannot wait, since its text with its
 * link is kept nowhere (a quote, a purchase order, a deposit, the papers of a shipment, a tracking link that goes by itself); NORMAL a mail a person wrote on a record, which
 * can wait in the queue; LAST the app's own notices and lists, which also stand on the screen.
 */
export const MAIL_TURNS = ['FIRST', 'PUBLIC', 'LINKS', 'NORMAL', 'LAST'] as const
export type MailTurn = (typeof MAIL_TURNS)[number]
/** What a person without a login can make us send, by its template. */
const PUBLIC_TEMPLATES = /^(auth\.portal_sign_in|auth\.password_reset|links\.files_renewed)$/
/** At most so many of them to one address in 24 hours. */
export const MAX_PUBLIC_A_DAY = 10
/** Asked for by somebody without a login; the same mail sent by a person of the office (`byOffice`) is not. */
export const isPublicMail = (mail: { readonly templateKey: string; readonly byOffice: boolean }): boolean => !mail.byOffice && PUBLIC_TEMPLATES.test(mail.templateKey)
/** Only these may use the whole day: every other mail stops before the number of the codes, however many the app sends by itself. */
const DOOR_TEMPLATES = /^(auth|alarm)\./
const LAST_TEMPLATES = /^(notifications|portal|exports|insights|production|reports)\./

/** `canWait`: its whole text is kept, so it can go later. */
export function mailTurnOf(mail: { readonly templateKey: string; readonly onThread: boolean; readonly canWait: boolean; readonly byOffice?: boolean }): MailTurn {
  if (mail.onThread) return mail.canWait ? 'NORMAL' : 'LINKS'
  if (isPublicMail({ templateKey: mail.templateKey, byOffice: mail.byOffice ?? false })) return 'PUBLIC'
  return LAST_TEMPLATES.test(mail.templateKey) ? 'LAST' : DOOR_TEMPLATES.test(mail.templateKey) ? 'FIRST' : 'LINKS'
}

/**
 * How the mails of 24 hours are shared, so that no kind shuts out another. PUBLIC has a number of its own and the two are counted apart:
 * whatever papers and notices went, a customer still gets a code, and strangers who ask again and again use up nothing else. What can
 * wait stops first; LINKS go on into the last ones of the day, but never into the number of the codes; notices stop earlier still.
 *   a day of 100:  papers to 50, notices to 40, 20 more for links and invitations, codes 30 of their own
 *   a day of 500:  papers to 380, notices to 304, 20 more for links and invitations, codes 100 of their own
 */
const publicShare = (dailyLimit: number): number => Math.min(100, Math.floor(dailyLimit * 0.3))
const doorShare = (dailyLimit: number): number => Math.min(20, Math.floor(dailyLimit * 0.2))
/** The mails a turn may use up to: FIRST of the whole day; PUBLIC of its own; the others of the day without PUBLIC. */
export function turnLimit(dailyLimit: number, turn: MailTurn): number {
  if (turn === 'FIRST') return dailyLimit
  if (turn === 'PUBLIC') return publicShare(dailyLimit)
  if (turn === 'LINKS') return dailyLimit - publicShare(dailyLimit)
  const papers = dailyLimit - publicShare(dailyLimit) - doorShare(dailyLimit)
  return turn === 'NORMAL' ? papers : Math.floor(papers * 0.8)
}

/** May a mail to so many people go now, after `used` (and of these `usedPublic` asked for without a login) in the last 24 hours? */
export function fitsToday(input: { readonly used: number; readonly usedPublic: number; readonly dailyLimit: number; readonly recipients: number; readonly turn: MailTurn }): boolean {
  const { used, usedPublic, dailyLimit, recipients, turn } = input
  if (used + recipients > dailyLimit) return false
  const share = turnLimit(dailyLimit, turn)
  const own = turn === 'FIRST' ? used : turn === 'PUBLIC' ? usedPublic : used - usedPublic
  if (own + recipients <= share) return true
  // One mail to more people than its share would never go: it may take what is left before the codes' number. Only in a day so small that this too
  // could never hold it (a mail goes to 50 people at most: a day of 71 or less) it takes the whole day, when the day is free for it.
  const most = turnLimit(dailyLimit, 'LINKS')
  return turn !== 'PUBLIC' && recipients > share && (own + recipients <= most || recipients > most)
}

/** When enough of the last 24 hours' mails (the codes are counted apart) are old enough again for the next normal mail (null: now, or nobody knows). */
export function nextTurnAt(sent: readonly { readonly at: Date; readonly recipients: number; readonly isPublic: boolean }[], dailyLimit: number, now: Date): Date | null {
  const limit = turnLimit(dailyLimit, 'NORMAL')
  const own = sent.filter((mail) => !mail.isPublic)
  let used = own.reduce((sum, mail) => sum + mail.recipients, 0)
  if (used < limit) return null
  for (const mail of own.sort((a, b) => a.at.getTime() - b.at.getTime())) {
    used -= mail.recipients
    if (used < limit) return new Date(Math.max(now.getTime(), mail.at.getTime() + DAY_WINDOW_MS))
  }
  return null
}

// ---- why a mail waits, why it did not go --------------------------------------------------------------------------------------

/** Why a queued mail does not go yet (EmailOutbound.waitingFor). */
export const EMAIL_WAIT_REASONS = ['DAILY_LIMIT', 'PAUSED', 'SIGN_IN', 'NO_ANSWER', 'NOT_NOW'] as const
export type EmailWaitReason = (typeof EMAIL_WAIT_REASONS)[number]

/**
 * What was true when a mail was written and is not any more, asked again before a mail that waited leaves and before one is sent again:
 * the person is no contact any more · the person has another address now · the address belongs to another customer now · nothing is due (any more, or not this amount) · a newer
 * paper was made · the same was sent anew by somebody · the record is over (cancelled).
 */
export const NOT_TRUE_ANY_MORE = ['CONTACT_GONE', 'ADDRESS_CHANGED', 'OTHER_CUSTOMER', 'NOT_DUE', 'OLD_PAPER', 'SENT_ANEW', 'RECORD_OVER'] as const
export type NotTrueAnyMore = (typeof NOT_TRUE_ANY_MORE)[number]
/** Whom a mail was written for: a contact or a portal person, and where their address stands in it ("to/0"). Kept in its first audit row. */
export interface WrittenFor {
  readonly kind: 'CONTACT' | 'USER'
  readonly id: string
  readonly at: string
}
export const writtenForOf = (kept: unknown): readonly WrittenFor[] =>
  (Array.isArray(kept) ? (kept as readonly Partial<WrittenFor>[]) : []).filter((row): row is WrittenFor => (row?.kind === 'CONTACT' || row?.kind === 'USER') && typeof row.id === 'string' && /^(to|cc|bcc)\/\d+$/.test(row.at ?? ''))

/** `address|party` for each address outside the customer that an audit row says a person let through; an empty set for anything else. */
export function knownAddressesOf(kept: unknown): ReadonlySet<string> {
  const rows = Array.isArray(kept) ? (kept as readonly { address?: unknown; parties?: unknown }[]) : []
  return new Set(rows.flatMap((row) => (typeof row?.address === 'string' && Array.isArray(row.parties) ? row.parties.map((party) => `${normalizeAddress(row.address as string)}|${String(party)}`) : [])))
}
export const isNotTrueAnyMore = (code: string | null | undefined): code is NotTrueAnyMore => (NOT_TRUE_ANY_MORE as readonly string[]).includes(code ?? '')

/** Why a mail did not go (EmailOutbound.failureCode): the codes of the mail service, and our own. */
export const EMAIL_FAILURE_CODES = [...MAILBOX_PROBLEMS, 'BLOCKED_ADDRESS', 'NO_MAILBOX', 'DISCONNECTED', 'PAUSED', 'WAITED_TOO_LONG', 'TOO_MANY_CODES', 'PHOTO_PLACE', ...NOT_TRUE_ANY_MORE] as const
export type EmailFailureCode = (typeof EMAIL_FAILURE_CODES)[number]
export const isFailureCode = (value: string | null | undefined): value is EmailFailureCode => (EMAIL_FAILURE_CODES as readonly string[]).includes(value ?? '')

/** The code of a mail that failed before codes were kept, read from its text (null: only its own words say it). */
export function failureCodeOf(row: { readonly failureCode: string | null; readonly lastError: string | null }): EmailFailureCode | null {
  if (isFailureCode(row.failureCode)) return row.failureCode
  if (row.lastError === null) return null
  if (row.lastError.startsWith('suppressed:')) return 'BLOCKED_ADDRESS'
  if (row.lastError.startsWith('the sending identity is disabled')) return 'NO_MAILBOX'
  return null
}

/** Is a domain one many people share at a mail service (nobody's own company domain)? */
export const isMailboxIdentity = (identity: { readonly replyDomain: string }): boolean => identity.replyDomain === OWN_MAILBOX_REPLY_DOMAIN

/** The domain a mailbox's identity keeps (its address's: the Message-ID needs one). */
export const mailboxDomainOf = (address: string): string => addressDomain(address)

/**
 * Why the app itself says no about the mailbox or a mail sent again: the path `refusal/<CODE>` of a 409. The words beside it are the
 * server's (English); a page has its own for each code.
 */
export const MAIL_REFUSALS = {
  NO_LOGIN_ADDRESS: saidAlways('Your login has no mail address: the test mail has nowhere to go.', 'Il tuo accesso non ha un indirizzo e-mail: l’e-mail di prova non sa dove andare.'),
  NO_COMPANY: saidAlways('Make your company first: mails go out in its name.', 'Prima crea la tua società: le e-mail partono a suo nome.'),
  PAUSED: saidAlways('The mailbox is paused. Let it go on first.', 'La casella è in pausa. Prima falla ripartire.'),
  CHANGED: saidAlways('The mailbox changed meanwhile. Look at it again.', 'La casella è cambiata nel frattempo. Guardala di nuovo.'),
  SOMEBODY_ELSE: saidAlways('Somebody else is connecting a mailbox at this moment. Look again.', 'In questo momento qualcun altro collega una casella. Guarda di nuovo.'),
  NOT_CONNECTED: saidAlways('No mailbox is connected.', 'Nessuna casella è collegata.'),
  NO_MAIL: saidAlways('No mail can go now: connect your mailbox first.', 'Adesso non parte nessuna e-mail: prima collega la tua casella.'),
  BLOCKED_ADDRESS: saidAlways('No mail goes to this address: it is blocked. Let it go first, under Blocked addresses.', 'A questo indirizzo non va nessuna e-mail: è bloccato. Prima sbloccalo, in Indirizzi bloccati.'),
  SEES_NO_PRICES: saidAlways('The login of this person shows no prices, and this mail shows prices: write to somebody else.', 'L’accesso di questa persona non mostra i prezzi, e questa e-mail li mostra: scrivi a qualcun altro.'),
  MAY_ARRIVE_TWICE: saidAlways('The mail service gave no answer: this mail may have arrived. Send it again only if it did not.', 'Il servizio di posta non ha risposto: forse questa e-mail è arrivata. Mandala di nuovo solo se non è arrivata.'),
  WENT_ALREADY: saidAlways('Only a mail that did not go can be sent again.', 'Si manda di nuovo solo una e-mail che non è partita.'),
  INVITATION_OVER: saidAlways('This invitation was already accepted or stopped.', 'Questo invito è già stato accettato o fermato.'),
  TEXT_NOT_KEPT: saidAlways('This mail carried a link that is kept nowhere: send a new link from its own page.', 'Questa e-mail aveva un link che non si conserva: manda un link nuovo dalla sua pagina.'),
  TOO_OLD: saidAlways('This mail is older than 30 days: write a new one.', 'Questa e-mail ha più di 30 giorni: scrivine una nuova.'),
  NOT_WAITING: saidAlways('This mail does not wait any more: it went, or it did not go.', 'Questa e-mail non aspetta più: è partita, o non è partita.'),
  CONTACT_GONE: saidAlways('This person is no longer a contact of the customer: write to somebody else.', 'Questa persona non è più un contatto del cliente: scrivi a qualcun altro.'),
  ADDRESS_CHANGED: saidAlways('This person has another address now: look at both, then send it to the new one.', 'Adesso questa persona ha un altro indirizzo: guardali tutti e due, poi manda a quello nuovo.'),
  OTHER_CUSTOMER: saidAlways('This address belongs to another customer now.', 'Adesso questo indirizzo è di un altro cliente.'),
  NOT_DUE: saidAlways('Nothing is due any more, or not this amount: look at the invoices first.', 'Non c’è più niente da pagare, o non questo importo: prima guarda le fatture.'),
  OLD_PAPER: saidAlways('A newer version of this paper was made: send that one from its own page.', 'C’è una versione più nuova di questo documento: manda quella dalla sua pagina.'),
  SENT_ANEW: saidAlways('The same was sent anew meanwhile: this one would arrive a second time.', 'Nel frattempo è già partita di nuovo: questa arriverebbe una seconda volta.'),
  RECORD_OVER: saidAlways('What this mail is about was cancelled.', 'Ciò di cui parla questa e-mail è stato annullato.'),
  CANNOT_LOOK: saidAlways('The app can look for mails that came back only in a Google mailbox.', 'L’app cerca le e-mail tornate indietro solo in una casella Google.'),
} as const
export type MailRefusal = keyof typeof MAIL_REFUSALS

export const mailRefused = (code: MailRefusal): DomainError => new DomainError('conflict', MAIL_REFUSALS[code], [{ path: `refusal/${code}`, message: MAIL_REFUSALS[code] }])
