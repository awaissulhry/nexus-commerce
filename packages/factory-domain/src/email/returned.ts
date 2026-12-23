import type { MailboxService } from './mailbox'
import { isAddress, normalizeAddress } from './rules'

/**
 * Mails that came back to the factory's own mailbox, pure. A mail service takes every mail first and writes back later: "this mail did not
 * arrive". The app looks into the mailbox for these letters and for nothing else (apps/factory-api adapters/mailbox/imap.ts holds the wall);
 * here is what such a letter's report says. A report is RFC 3464: lines of `Name: value`, a group for the mail and one for each address.
 *
 * Of a letter nothing is kept but: which of our mails, which of its addresses, the code, and when it was seen.
 */

/** Where a mailbox can be read with the key it has. Microsoft takes no password for reading; another service's reading server is not known. */
export const RETURN_SERVERS: Readonly<Partial<Record<MailboxService, { readonly host: string; readonly port: 993 }>>> = Object.freeze({
  GMAIL: { host: 'imap.gmail.com', port: 993 },
})
export const canLookForReturned = (service: MailboxService): boolean => RETURN_SERVERS[service] !== undefined

/** Who writes such letters: the mail server itself, by one of its two old names. Never a person. */
export const RETURN_WRITERS = ['mailer-daemon', 'postmaster'] as const
/** Is this the From line of a mail server? (Its address is asked, never the name before it.) */
export function isReturnWriter(from: string): boolean {
  const address = /<([^<>]+)>\s*$/.exec(from.trim())?.[1] ?? from.trim()
  const local = address.slice(0, Math.max(0, address.lastIndexOf('@'))).trim().toLowerCase()
  return (RETURN_WRITERS as readonly string[]).includes(local)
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
  /** The Message-IDs the report itself names. */
  readonly mailIds: readonly string[]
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
/** The Message-IDs in some lines of a letter's head. */
export function mailIdsIn(head: string, names: readonly string[] = ['in-reply-to', 'references', 'message-id', 'x-google-original-message-id', 'x-original-message-id']): string[] {
  const fields = fieldsOf(head)
  return [...new Set(names.flatMap((name) => fields.get(name) ?? []).flatMap((value) => value.match(IDS) ?? []))].slice(0, 30)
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
  return { mailIds: mailIdsIn(groups[0] ?? ''), failed: [...failed.values()], later }
}
