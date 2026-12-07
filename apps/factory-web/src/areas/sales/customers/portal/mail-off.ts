import type { Invited } from '../../../admin/users/partners/api'
import type { PortalNotice } from './model'

/**
 * Glitch hunt C1–C2 (2026-12-07; api platform/auth/partners/hand-link.ts): the notice after a portal invitation says what
 * the API answered — never "sent" when no mail went. While no mail can go (an own server before its mail) the answer holds
 * the portal sign-in link ONCE (15 minutes, one use) for the office to give by hand: the notice shows it with Copy.
 */

/** After "Invite": sent · not sent · the link to give by hand · a repeat (the link was shown before). */
export function invitedNotice(answer: Invited, who: { readonly name: string; readonly email: string }): PortalNotice {
  const params = { name: who.name, email: who.email }
  if (answer.delivery === 'link' && answer.link) return { key: 'done.invitedLink', tone: 'warning', params, links: [{ name: who.name, link: answer.link }] }
  if (answer.delivery === 'link_given' || answer.delivery === 'link') return { key: 'done.linkGiven', tone: 'warning', params }
  if (answer.delivery === 'not_sent') return { key: 'done.invitedNotSent', tone: 'warning', params }
  return { key: 'done.invited', tone: 'success', params }
}

/** After "Send the invitation again" over the ticked people: the run's own notice, unless a mail did not go. */
export function resendNotice(plain: PortalNotice, answers: ReadonlyArray<{ readonly name: string; readonly answer: Invited }>): PortalNotice {
  const links = answers.flatMap(({ name, answer }) => (answer.delivery === 'link' && answer.link ? [{ name, link: answer.link }] : []))
  if (links.length > 0) return { ...plain, key: 'done.resendLinks', tone: 'warning', params: { count: links.length }, links }
  const notSent = answers.filter(({ answer }) => answer.delivery === 'not_sent').length
  if (notSent > 0) return { ...plain, key: 'done.resendNotSent', tone: 'warning', params: { count: notSent } }
  return plain
}
