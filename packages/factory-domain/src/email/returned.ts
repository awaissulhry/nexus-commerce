import type { MailboxService } from './mailbox'
import { isAddress, normalizeAddress } from './rules'

/**
 * Mails that came back to the factory's own mailbox, pure. A mail service takes every mail first and writes back later: "this mail did not
 * arrive". The app looks into the mailbox for these letters and for nothing else (apps/factory-api adapters/mailbox/imap.ts holds the wall);
 * here is what such a letter's report says. A report is RFC 3464: lines of `Name: value`, a group for the mail and one for each address.
 *
 * Of a letter nothing is kept but: which of our mails, which of its addresses, the code, and when it was seen.
 */

/**
 * The mail services whose mailbox can be read with the key it has, and how a letter of their own is known: its writer's domain, and the name
 * under which the service writes down what it checked. Microsoft takes no password for reading; another service's reading server is not known.
 */
export const RETURN_SERVICES: Readonly<Partial<Record<MailboxService, { readonly domain: string; readonly checks: string }>>> = Object.freeze({
  GMAIL: { domain: 'googlemail.com', checks: 'mx.google.com' },
})
export const canLookForReturned = (service: MailboxService): boolean => RETURN_SERVICES[service] !== undefined

/** Who writes such letters: the mail server itself, by one of its two old names. Never a person. */
export const RETURN_WRITERS = ['mailer-daemon', 'postmaster'] as const
/** Is this the From line of a mail server? (Its address is asked, never the name before it.) */
export function isReturnWriter(from: string): boolean {
  const address = /<([^<>]+)>\s*$/.exec(from.trim())?.[1] ?? from.trim()
  const local = address.slice(0, Math.max(0, address.lastIndexOf('@'))).trim().toLowerCase()
  return (RETURN_WRITERS as readonly string[]).includes(local)
}

/**
 * A head's value without its quoted texts and its comments (a comment may stand in a comment): whoever wrote the letter can put any words
 * there, also ones that look like the mail service's own. Null: a quote or a comment that never ends.
 */
function bareOf(value: string): string | null {
  let out = ''
  let deep = 0
  let quoted = false
  for (let at = 0; at < value.length; at++) {
    const sign = value[at]!
    if (sign === '\\') {
      // One that hides the next sign, outside of both: nobody writes that here.
      if (!quoted && deep === 0) return null
      at++
    } else if (quoted) quoted = sign !== '"'
    else if (sign === '(') {
      deep++
      out += ' '
    } else if (sign === ')') {
      if (deep-- === 0) return null
    } else if (deep > 0) continue
    else if (sign === '"') {
      quoted = true
      out += ' '
    } else out += sign
  }
  return quoted || deep > 0 ? null : out
}

/**
 * Did the mail service itself write this letter? One From with one address, of its own domain; and its own check (the FIRST
 * Authentication-Results: it writes it on top of whatever came with the letter) says once, whole word for whole word, that this is true.
 * Everybody can write "mailer-daemon@…", and can put words into the check through the addresses of a letter: whatever is not exactly so is a no,
 * and then a person decides.
 */
export function isOwnWriter(head: string, own: { readonly domain: string; readonly checks: string }): boolean {
  const fields = fieldsOf(head)
  const from = fields.get('from') ?? []
  const writer = from.length === 1 ? bareOf(from[0]!)?.trim() : undefined
  const address = writer === undefined ? null : (/^[^<>@,;:]*<([^<>@,;:\s]+)@([^<>@,;:\s]+)>$/.exec(writer) ?? /^([^<>@,;:\s]+)@([^<>@,;:\s]+)$/.exec(writer))
  if (!address || !(RETURN_WRITERS as readonly string[]).includes(address[1]!.toLowerCase()) || address[2]!.toLowerCase() !== own.domain) return false
  const [by, ...parts] = bareOf(fields.get('authentication-results')?.[0] ?? '')?.toLowerCase().split(';').map((part) => part.trim()) ?? []
  const said = parts.filter((part) => /^dmarc\b/.test(part))
  if (by !== own.checks || said.length !== 1 || !/^dmarc=pass(?:\s|$)/.test(said[0]!)) return false
  const about = said[0]!.split(/\s+/).filter((word) => word.startsWith('header.from'))
  return about.length === 1 && about[0] === `header.from=${own.domain}`
}

/** The oldest letter asked for. */
export const RETURNED_DAYS = 3
/** A mail sent longer ago than this is not looked for: its letter came long before. */
export const RETURNED_MAIL_DAYS = 10
/** How often the app looks: soon after a mail went, and seldom while only a late letter can come. */
export const LOOK_SOON_MS = 60 * 60_000
export const LOOK_SELDOM_MS = 30 * 60_000

/**
 * Why a mail came back, for the person who sent it:
 *
 *   WRONG_ADDRESS  the address (or its domain) does not exist, or takes no mail any more: it is blocked
 *   FULL           the mailbox there is full
 *   REFUSED        their mail server did not take this mail, or could not be reached for days
 */
export const RETURN_REASONS = ['WRONG_ADDRESS', 'FULL', 'REFUSED'] as const
export type ReturnReason = (typeof RETURN_REASONS)[number]

/** The enhanced codes (RFC 3463) that say "this address is wrong": no such mailbox, no such domain, not an address, moved, no mail there, switched off, no way to the domain. */
const WRONG = new Set(['5.1.1', '5.1.2', '5.1.3', '5.1.6', '5.1.10', '5.2.1', '5.4.4'])

export function returnReasonOf(code: string): ReturnReason {
  if (WRONG.has(code)) return 'WRONG_ADDRESS'
  return /^[45]\.2\.2$/.test(code) ? 'FULL' : 'REFUSED'
}

const CAME_BACK = 'came back '
/** What stands on the mail: the code and nothing of the letter. */
export const returnedNote = (code: string): string => `${CAME_BACK}${code}`
/** Why it came back, read from what stands on the mail (a mail domain's service writes `bounce Permanent/…`); null: it did not. */
export function returnedWhyOf(mail: { readonly bounceKind: string | null; readonly lastError: string | null }): ReturnReason | null {
  if (mail.bounceKind === null) return null
  if (mail.lastError?.startsWith(CAME_BACK)) return returnReasonOf(mail.lastError.slice(CAME_BACK.length))
  return mail.bounceKind === 'PERMANENT' ? 'WRONG_ADDRESS' : /MailboxFull/i.test(mail.lastError ?? '') ? 'FULL' : 'REFUSED'
}

export interface ReturnedAddress {
  readonly address: string
  /** `5.1.1` */
  readonly code: string
}

export interface ReturnReport {
  /** The addresses it did not arrive at, for good. */
  readonly failed: readonly ReturnedAddress[]
  /** "I try again for some days": nothing has come back. */
  readonly later: number
}

/** `Name: value` lines, a folded line joined to the one before it. A name that comes twice keeps both. */
function fieldsOf(text: string): Map<string, string[]> {
  const fields = new Map<string, string[]>()
  for (const line of text.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const at = line.indexOf(':')
    if (at <= 0) continue
    const name = line.slice(0, at).trim().toLowerCase()
    fields.set(name, [...(fields.get(name) ?? []), line.slice(at + 1).trim()])
  }
  return fields
}

const IDS = /<[^<>\s]{3,250}>/g
/**
 * The ONE mail a letter is about: the number of the mail inside it (`inside`: a few lines of that mail's head), when it is there; else the mail
 * the letter answers; else the last of the conversation. Never "one of them": a conversation may begin with a mail of ours and go on with one
 * that somebody wrote by hand, and that one is not ours.
 */
export function returnedMailId(head: string, inside: string | null): string | null {
  const last = (text: string, name: string): string | null => fieldOf(text, name).match(IDS)?.at(-1) ?? null
  // Google keeps the number we gave beside its own, when it gave the mail another one.
  const within = inside === null ? null : (last(inside, 'x-google-original-message-id') ?? last(inside, 'message-id'))
  return within ?? last(head, 'in-reply-to') ?? last(head, 'references')
}

/** The value of one field of a letter's head, or ''. */
export const fieldOf = (head: string, name: string): string => fieldsOf(head).get(name)?.[0] ?? ''

/** `rfc822; nobody@customer.example` */
const addressIn = (value: string | undefined): string | null => {
  const address = normalizeAddress((value ?? '').replace(/^[^;]*;/, '').trim().replace(/^<|>$/g, ''))
  return isAddress(address) ? address : null
}

const CODE = /\b([245]\.\d{1,3}\.\d{1,3})\b/

/** Reads the report of a letter that says "this mail did not arrive" (its part `message/delivery-status`). */
export function readReturnReport(text: string): ReturnReport {
  const groups = text.replace(/\r\n/g, '\n').split(/\n[ \t]*\n+/).filter((group) => group.trim() !== '')
  const failed = new Map<string, ReturnedAddress>()
  let later = 0
  for (const group of groups) {
    const fields = fieldsOf(group)
    const action = fields.get('action')?.[0]?.toLowerCase().split(/[\s;(]/)[0]
    if (action === 'delayed') later++
    if (action !== 'failed') continue
    const status = CODE.exec(fields.get('status')?.[0] ?? '')?.[1] ?? '5.0.0'
    // "Something went wrong" (x.0.0): the other server's own answer often says more.
    const said = /\.0\.0$/.test(status) ? /(?:^|[^\d.])[45]\d\d[- ]([45]\.\d{1,3}\.\d{1,3})\b/.exec(fields.get('diagnostic-code')?.[0] ?? '')?.[1] : undefined
    const code = said ?? status
    if (code.startsWith('2.')) continue
    // The address we wrote to stands in Original-Recipient when the mail was sent on to another one.
    for (const name of ['original-recipient', 'final-recipient']) {
      const address = addressIn(fields.get(name)?.[0])
      if (address && !failed.has(address)) failed.set(address, { address, code })
    }
  }
  return { failed: [...failed.values()], later }
}
