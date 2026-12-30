import type { SkipReason } from '@nexus/factory-domain/email-in/rules'
import { BROUGHT_MAIL_ASKS, BROUGHT_MAIL_MAX_BYTES, broughtTimeProblem, isCut, type BroughtMailAsk, type BroughtMailRefusal } from '@nexus/factory-domain/threads/brought-mail'

/**
 * "They wrote a mail…": what a customer or a supplier wrote to a mailbox that the app does not read, put into the chat by a person: its file dropped, or its
 * words pasted. The rules are the server's (factory-domain threads/brought-mail); this file says what the window shows and what its one button waits for.
 */

export const BROUGHT_MAIL_NS = 'record-thread-mail'

/** A contact of the customer: who may have written it. */
export interface Writer {
  readonly id: string
  readonly name: string
}

/** The dropped file as the server read it. */
export interface MailLook {
  readonly from: { readonly address: string; readonly name: string | null }
  readonly contactId: string | null
  readonly at: string | null
  readonly body: string
  /** It is longer than a message may be: its end is left out. */
  readonly cut: boolean
  readonly files: readonly { readonly key: string; readonly name: string; readonly sizeBytes: number }[]
  readonly leftOut: readonly { readonly name: string; readonly reason: SkipReason }[]
  readonly asks: readonly BroughtMailAsk[]
  /** The e-invoices it brings, for who may read them in. */
  readonly invoices: readonly string[]
}

export type MailFile =
  | { readonly state: 'reading'; readonly name: string }
  | { readonly state: 'read'; readonly name: string; readonly look: MailLook }
  /** Why it cannot stand here, in the reader's words; null: nobody knows, it can be tried again. */
  | { readonly state: 'refused'; readonly name: string; readonly why: string | null }

export interface BroughtWork {
  readonly file: MailFile | null
  readonly text: string
  readonly contactId: string
  /** When they wrote the pasted words (or a mail that does not say it). */
  readonly at: string
  /** What the server wants a person to look at first. */
  readonly asks: readonly BroughtMailAsk[]
  /** "It is the right mail". */
  readonly sure: boolean
  /** The keys of its files that show prices, as the person says. */
  readonly priced: readonly string[]
  /** Why the last press did not go, in the reader's words. */
  readonly said: string | null
}

export const emptyWork = (now: string, writers: readonly Writer[] = []): BroughtWork => ({ file: null, text: '', contactId: only(writers), at: now, asks: [], sure: false, priced: [], said: null })

/** One contact: it is them. */
const only = (writers: readonly Writer[]): string => (writers.length === 1 ? writers[0]!.id : '')

/** The contacts came after the window opened. */
export const withWriters = (work: BroughtWork, writers: readonly Writer[]): BroughtWork => (work.contactId === '' ? { ...work, contactId: only(writers) } : work)

/** A file from outside that is a mail: it opens this window, wherever it is dropped in the chat. An Outlook file too: the window says what to do with it. */
export const isMailFile = (file: Pick<File, 'name' | 'type'>): boolean => /\.(eml|msg)$/i.test(file.name) || file.type === 'message/rfc822' || file.type === 'application/vnd.ms-outlook'

/** The first mail among dropped files, and the rest that go the box's own way (one mail at a time: a second one is dropped after it). */
export function partMail<T extends Pick<File, 'name' | 'type'>>(files: readonly T[]): { readonly mail: T | null; readonly rest: T[] } {
  const mail = files.find(isMailFile) ?? null
  return { mail, rest: files.filter((file) => !isMailFile(file)) }
}

/** Too large to send at all (the server would say the same). */
export const tooLarge = (file: Pick<File, 'size'>): boolean => file.size > BROUGHT_MAIL_MAX_BYTES

/** What was typed about who and when goes with a file only where the mail does not say it. */
export const asksWho = (work: BroughtWork): boolean => work.file === null || (work.file.state === 'read' && work.file.look.contactId === null)
export const asksWhen = (work: BroughtWork): boolean => work.file === null || (work.file.state === 'read' && work.file.look.at === null)

/** The dropped mail holds an e-invoice and nothing for the chat: once that is read in, the window has done its work. */
export const hasNothingElse = (work: BroughtWork): boolean => work.file?.state === 'read' && work.file.look.body === '' && work.file.look.files.length === 0

/** Every e-invoice of it lies in the books (`inBooks`, by name) and nothing is left for the chat. */
export const isDone = (work: BroughtWork, inBooks: readonly string[]): boolean => hasNothingElse(work) && work.file?.state === 'read' && work.file.look.invoices.every((name) => inBooks.includes(name))

/** Why "Put it in the chat" waits: a key of `record-thread-mail`, or a refusal whose words the domain has in both languages; null: it goes. */
export function heldBy(work: BroughtWork, now: Date): { readonly key: string } | { readonly refusal: BroughtMailRefusal } | null {
  if (work.file?.state === 'reading') return { key: 'held.reading' }
  if (work.file?.state === 'refused') return { key: 'held.refused' }
  if (work.file === null && work.text.trim() === '') return { key: 'held.empty' }
  if (hasNothingElse(work)) return { key: 'held.invoiceOnly' }
  if (asksWho(work) && work.contactId === '') return { refusal: 'NO_CONTACT' }
  const time = asksWhen(work) ? broughtTimeProblem(new Date(work.at), now) : null
  if (time) return { refusal: time }
  if (work.asks.length > 0 && !work.sure) return { key: 'held.sure' }
  return null
}

/** "This file shows prices": only who sees prices opens it then. */
export const pricedOr = (work: BroughtWork, key: string, on: boolean): BroughtWork => ({ ...work, priced: [...work.priced.filter((one) => one !== key), ...(on ? [key] : [])] })

/** What was changed may be another mail: what was asked about it, and the yes to it, are gone. */
export const changed = (work: BroughtWork, by: Partial<Pick<BroughtWork, 'text' | 'contactId' | 'at'>>): BroughtWork => {
  const next = { ...work, ...by, said: null }
  return by.text !== undefined && by.text !== work.text ? { ...next, asks: [], sure: false } : next
}

/** The server's no: what only asks a person becomes a question in the window, everything else is said. */
export function afterNo(work: BroughtWork, codes: readonly string[], said: string): BroughtWork {
  const asks = BROUGHT_MAIL_ASKS.filter((ask) => codes.includes(ask))
  return asks.length > 0 ? { ...work, asks, sure: false, said: null } : { ...work, said }
}

/** What the mail says, as the server took it, for the page it was put in from. */
export interface MailSaid {
  readonly subject: string | null
  readonly text: string
}

/** The fields of an order's draft with the mail's words where they were empty; what somebody typed stays. */
export const filledFrom = <T extends { readonly subject: string; readonly note: string }>(typed: T, mail: MailSaid, most: { readonly subject: number; readonly note: number }): Pick<T, 'subject' | 'note'> =>
  ({ subject: typed.subject.trim() === '' ? (mail.subject ?? '').slice(0, most.subject) : typed.subject, note: typed.note.trim() === '' ? mail.text.slice(0, most.note) : typed.note }) as Pick<T, 'subject' | 'note'>
/** The mail is taken back: each field as it was, unless somebody wrote in it since. */
export const emptiedAgain = <T extends { readonly subject: string; readonly note: string }>(now: T, filled: Pick<T, 'subject' | 'note'>, before: Pick<T, 'subject' | 'note'>): Pick<T, 'subject' | 'note'> =>
  ({ subject: now.subject === filled.subject ? before.subject : now.subject, note: now.note === filled.note ? before.note : now.note }) as Pick<T, 'subject' | 'note'>

/** What was dropped or pasted is longer than a message may be. */
export const cutBy = (work: BroughtWork): boolean => (work.file?.state === 'read' ? work.file.look.cut : work.file === null && isCut({ text: work.text }))

/** Its words in the window: the beginning is enough to know the mail again. */
export const SHOWN_LETTERS = 600
export const beginningOf = (body: string): string => (body.length > SHOWN_LETTERS ? `${body.slice(0, SHOWN_LETTERS).trimEnd()}…` : body)

/** What of it is not kept, without the little pictures of a signature, and without an e-invoice that has a door of its own. */
export const notKept = (look: Pick<MailLook, 'leftOut'> & Partial<Pick<MailLook, 'invoices'>>): MailLook['leftOut'] => look.leftOut.filter((part) => part.reason !== 'inline' && !look.invoices?.includes(part.name))
