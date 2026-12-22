import type { Invited } from '../../../admin/users/partners/api'
import type { PortalNotice } from './model'

/**
 * Glitch hunt C1–C2 (2026-12-07): the notice after a portal invitation says what the API answered — never "sent" when no mail went.
 * The first visit's own link (7 days, one person, one use) is answered ONCE, whatever became of the mail: the notice shows it with Copy
 * and forgets it when it is dismissed.
 */

/** After "Invite": the link to give by hand (and whether the mail went too) · sent · not sent · a repeat (the link was shown before). */
export function invitedNotice(answer: Invited, who: { readonly name: string; readonly email: string }): PortalNotice {
  const params = { name: who.name, email: who.email }
  const links = answer.link ? { links: [{ name: who.name, link: answer.link }] } : {}
  if (answer.delivery === 'not_sent') return { key: 'done.invitedNotSent', tone: 'warning', params, ...links }
  if (answer.link) return { key: answer.delivery === 'sent' ? 'done.invitedSentLink' : 'done.invitedLink', tone: answer.delivery === 'sent' ? 'success' : 'warning', params, ...links }
  if (answer.delivery === 'link_given' || answer.delivery === 'link') return { key: 'done.linkGiven', tone: 'warning', params }
  return { key: 'done.invited', tone: 'success', params }
}

/** After "Send the invitation again" over the ticked people: the links to give, how many mails did not go, else the run's own notice. */
export function resendNotice(plain: PortalNotice, answers: ReadonlyArray<{ readonly name: string; readonly answer: Invited }>): PortalNotice {
  const links = answers.flatMap(({ name, answer }) => (answer.link ? [{ name, link: answer.link }] : []))
  const notSent = answers.filter(({ answer }) => answer.delivery === 'not_sent').length
  if (notSent > 0) return { ...plain, key: 'done.resendNotSent', tone: 'warning', params: { count: notSent }, ...(links.length > 0 ? { links } : {}) }
  if (links.length > 0) return { ...plain, key: 'done.resendLinks', tone: 'warning', params: { count: links.length }, links }
  return plain
}
