import { mailPage, mailWords } from '../email/page'
import type { MailWords } from './mail'

/**
 * th-backend-g step 2 (threads plan TH-6/TH-9; B-TH-279 "the new mail templates are read"): a mail made of a template's filled words —
 * the request's receipt (request.received) and the portal's new-message mail (thread.message_posted) — as plain text and HTML, ended by
 * the lines the sender adds (the portal's "Manage e-mails" and unsubscribe links, the company's legal footer). The words are the
 * company's version in use or the code's; every character a person wrote is escaped, and no link in the words is made live (the
 * text says the address). Composed in memory: the body is never stored. Pure.
 */

export interface ComposedWordsMail {
  readonly subject: string
  readonly text: string
  readonly html: string
}

/** The end of a mail: its text lines (after a blank line) and its HTML. */
export interface MailEnd {
  readonly text: readonly string[]
  readonly html: string
  /** Its link line becomes a button with these words (email/page mailWords); absent: the words alone. */
  readonly link?: { readonly site: string; readonly label: string }
}

export const SUBJECT_MAX = 200

/** The mail of a template's filled words, the subject on one line (at most 200 characters), with the sender's end. */
export function composeWordsMail(words: MailWords, end: MailEnd): ComposedWordsMail {
  const subject = words.subject.replace(/\s+/g, ' ').trim().slice(0, SUBJECT_MAX)
  return { subject, text: [words.body, ...end.text].join('\n'), html: mailPage(mailWords(words.body, end.link ?? null) + end.html) }
}
