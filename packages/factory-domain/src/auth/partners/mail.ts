import { mailLink, mailPage as page, mailText as paragraph } from '../../email/page'
import { clockOf } from '../../documents/model'
import { formatExpiry } from '../../email/compose'
import { footerOf, safeUrl } from '../../email/footer'
import type { PortalMailContext } from '../portal/mail'

/**
 * The partner people's e-mails (B-W2b-162; PLT-006, PLT-022; Owner answer C3: e-mail codes, no password), in Italian and
 * English, pure. The invitation's link is one of two (`opens`): WELCOME, the invitation's own link for the first visit (a
 * token in the address's fragment, one person, one use, until the invitation ends: the text says so and asks not to pass it on), or
 * SIGN_IN, the portal's sign-in page (no secret), where the person types their address and gets a code. The caller makes the text in
 * memory only: no row keeps a body.
 *
 *   auth.portal_invitation     who invited them to which company's portal, as which role, until when the invitation works
 *                              and, when there is one, the end of their access
 *   auth.portal_access_ending  their access ends on a date within 7 days; whom to ask if they still need it
 *
 * The template keys start with `auth.`: the mail delivery log shows them with the sign-in mail.
 */

export const PARTNER_MAIL_TEMPLATES = { invitation: 'auth.portal_invitation', access_ending: 'auth.portal_access_ending' } as const

export type PartnerMailInput =
  | {
      readonly template: 'auth.portal_invitation'
      readonly recipientName: string
      /** The company whose portal it is, as partners know it. */
      readonly portalName: string
      /** The partner organisation's name. */
      readonly organisation: string
      /** Who invited, as the person knows them ("Anna Rossi (Example S.r.l.)"). */
      readonly invitedBy: string
      /** The role's name (Buyer, Orders…). */
      readonly roleName: string
      /** The first visit's own link, or the portal's sign-in page (`opens`). */
      readonly link: string
      readonly opens: 'WELCOME' | 'SIGN_IN'
      readonly expiresAt: Date
      readonly accessUntil: Date | null
    }
  | {
      readonly template: 'auth.portal_access_ending'
      readonly recipientName: string
      readonly portalName: string
      readonly accessUntil: Date
      /** Whom to ask: "<company> (<address>)". */
      readonly contact: string
    }

export interface PartnerMail {
  readonly subject: string
  readonly text: string
  readonly html: string
}

const WORDS = {
  it: {
    hello: (name: string) => `Buongiorno ${name},`,
    inviteSubject: (portal: string) => `Invito al portale ${portal}`,
    invite: (by: string, portal: string, organisation: string, role: string) =>
      `${by} vi ha invitato al portale ${portal} per ${organisation}, con il ruolo ${role}.`,
    how: "Aprite il portale e scrivete questo indirizzo e-mail: vi inviamo un codice di 6 cifre per entrare. Non serve una password.",
    welcome: 'Aprite il link qui sotto per entrare la prima volta. Funziona una volta sola ed è solo per voi: non inoltratelo.',
    button: 'Apri il portale',
    inviteExpires: (when: string) => `L'invito vale fino al ${when}.`,
    accessUntil: (when: string) => `Il vostro accesso dura fino al ${when}.`,
    inviteIgnore: 'Se non conoscete chi vi ha invitato potete ignorare questa email.',
    endingSubject: (portal: string) => `Il vostro accesso al portale ${portal} sta per finire`,
    ending: (portal: string, when: string) => `il vostro accesso al portale ${portal} finisce il ${when}.`,
    endingAsk: (contact: string) => `Se vi serve ancora, scrivete a ${contact}.`,
  },
  en: {
    hello: (name: string) => `Hello ${name},`,
    inviteSubject: (portal: string) => `Invitation to the ${portal} portal`,
    invite: (by: string, portal: string, organisation: string, role: string) =>
      `${by} invited you to the ${portal} portal for ${organisation}, as ${role}.`,
    how: 'Open the portal and type this e-mail address: we send you a 6-digit code to sign in. No password is needed.',
    welcome: 'Open the link below for your first visit. It works once and is only for you: please do not pass it on.',
    button: 'Open the portal',
    inviteExpires: (when: string) => `The invitation works until ${when}.`,
    accessUntil: (when: string) => `Your access lasts until ${when}.`,
    inviteIgnore: 'If you do not know who invited you, you can ignore this e-mail.',
    endingSubject: (portal: string) => `Your access to the ${portal} portal ends soon`,
    ending: (portal: string, when: string) => `your access to the ${portal} portal ends on ${when}.`,
    endingAsk: (contact: string) => `If you still need it, write to ${contact}.`,
  },
} as const

/** The standard roles in Italian, as the portal names them (portal messages `role`); a role the factory named itself keeps its name. */
const ROLE_IT: Readonly<Record<string, string>> = Object.freeze({ Buyer: 'Acquisti', Finance: 'Amministrazione', Quality: 'Qualità', Designer: 'Stilista', Production: 'Produzione', Viewer: 'Consultazione', Admin: 'Amministratore', Orders: 'Ordini', Invoices: 'Fatture', Jobs: 'Lavorazioni', Accountant: 'Commercialista' })
const roleIn = (name: string, locale: 'it' | 'en'): string => (locale === 'it' ? (ROLE_IT[name] ?? name) : name)


/** The subject, text and HTML of one partner mail. Throws on a link that is not http(s). */
export function composePartnerMail(input: PartnerMailInput, context: PortalMailContext): PartnerMail {
  const words = WORDS[context.locale]
  const footer = footerOf(context.company, context.privacyUrl, context.locale)
  const hello = words.hello(input.recipientName)
  if (input.template === 'auth.portal_invitation') {
    const link = safeUrl(input.link)
    if (!link) throw new Error('A portal invitation needs an http(s) link.')
    const lines = [
      words.invite(input.invitedBy, input.portalName, input.organisation, roleIn(input.roleName, context.locale === 'it' ? 'it' : 'en')),
      input.opens === 'WELCOME' ? words.welcome : words.how,
      words.inviteExpires(formatExpiry(input.expiresAt, context.locale, context.timeZone ?? clockOf(context.company))),
      ...(input.accessUntil ? [words.accessUntil(formatExpiry(input.accessUntil, context.locale, context.timeZone ?? clockOf(context.company)))] : []),
      words.inviteIgnore,
    ]
    const text = [hello, lines[0], lines[1], link, ...lines.slice(2), footer.text].join('\n\n')
    const html = page(paragraph(hello) + paragraph(lines[0]!) + paragraph(lines[1]!) + mailLink(link, words.button) + lines.slice(2).map(paragraph).join('') + footer.html)
    return { subject: words.inviteSubject(input.portalName), text, html }
  }
  const ending = words.ending(input.portalName, formatExpiry(input.accessUntil, context.locale, context.timeZone ?? clockOf(context.company)))
  const ask = words.endingAsk(input.contact)
  const text = [hello, ending, ask, footer.text].join('\n\n')
  const html = page(paragraph(hello) + paragraph(ending) + paragraph(ask) + footer.html)
  return { subject: words.endingSubject(input.portalName), text, html }
}
