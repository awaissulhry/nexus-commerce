import { formatExpiry } from '../../email/compose'
import { escapeHtml, footerOf, safeUrl, type CompanyLegal } from '../../email/footer'
import type { Locale } from '../../email/rules'

/**
 * The portal's sign-in e-mails (B-W2b-159; PLT-050; design portal.signin email-step "One e-mail holds BOTH a link and a
 * 6-digit code"; the step-up dialog "We sent a 6-digit code to …"), in Italian and English, pure. The code and the link
 * are in the text and HTML only: the subject (stored on EmailOutbound) never holds them, and the caller keeps neither.
 *
 *   auth.portal_sign_in   the code, the link that signs in on Continue, until when both work, "ignore it if you did not
 *                         ask: nobody can sign in without the code"
 *   auth.portal_step_up   the code that confirms a sensitive act in an open portal session
 *
 *   auth.portal_tries_ended   a device was signed out after wrong passwords in a row: no code, no link, what to do
 *
 * The template keys start with `auth.`: the mail delivery log shows them as sign-in mail (platform/email-out/delivery).
 */

export const PORTAL_MAIL_TEMPLATES = { sign_in: 'auth.portal_sign_in', step_up: 'auth.portal_step_up', tries_ended: 'auth.portal_tries_ended' } as const

export type PortalMailInput =
  | {
      readonly template: 'auth.portal_sign_in'
      readonly recipientName: string
      /** The company whose portal it is, as partners know it. */
      readonly portalName: string
      readonly code: string
      readonly link: string
      readonly expiresAt: Date
    }
  | {
      readonly template: 'auth.portal_step_up'
      readonly recipientName: string
      readonly portalName: string
      readonly code: string
      readonly expiresAt: Date
    }
  | {
      readonly template: 'auth.portal_tries_ended'
      readonly recipientName: string
      readonly portalName: string
      /** How many wrong passwords in a row. */
      readonly tries: number
    }

export interface PortalMailContext {
  readonly locale: Locale
  readonly company: CompanyLegal
  readonly privacyUrl: string
  readonly timeZone?: string
}

export interface PortalMail {
  readonly subject: string
  readonly text: string
  readonly html: string
}

const WORDS = {
  it: {
    hello: (name: string) => `Buongiorno ${name},`,
    signInSubject: (portal: string) => `Accesso al portale ${portal}`,
    signInCode: (portal: string) => `ecco il codice per accedere al portale ${portal}:`,
    orLink: 'Oppure aprite questo link e premete Continua:',
    button: 'Apri il portale',
    signInExpires: (when: string) => `Il codice e il link valgono una sola volta, per 15 minuti, fino al ${when}.`,
    signInIgnore: 'Se non avete chiesto di accedere potete ignorare questa email: nessuno può entrare senza il codice.',
    stepUpSubject: (portal: string) => `Confermate la vostra identità - portale ${portal}`,
    stepUpCode: (portal: string) => `ecco il codice per confermare un'operazione sul portale ${portal}:`,
    stepUpExpires: (when: string) => `Il codice vale una sola volta, fino al ${when}.`,
    stepUpIgnore: 'Se non stavate usando il portale, avvisate subito il vostro contatto: qualcuno potrebbe usare il vostro accesso.',
    triesSubject: (portal: string) => `Password sbagliata più volte - portale ${portal}`,
    triesWhat: (portal: string, tries: number) => `su un dispositivo già collegato con il vostro accesso al portale ${portal} è stata scritta ${tries} volte di seguito una password sbagliata. Abbiamo scollegato quel dispositivo.`,
    triesYou: 'Eravate voi? Allora accedete di nuovo: la vostra password è sempre la stessa.',
    triesNotYou: 'Non eravate voi? Accedete, aprite «Account», cambiate la password e avvisate il vostro contatto: qualcuno potrebbe avere un vostro telefono o computer.',
  },
  en: {
    hello: (name: string) => `Hello ${name},`,
    signInSubject: (portal: string) => `Sign in to the ${portal} portal`,
    signInCode: (portal: string) => `here is your code to sign in to the ${portal} portal:`,
    orLink: 'Or open this link and press Continue:',
    button: 'Open the portal',
    signInExpires: (when: string) => `The code and the link work once, for 15 minutes, until ${when}.`,
    signInIgnore: 'If you did not ask to sign in, you can ignore this e-mail: nobody can sign in without the code.',
    stepUpSubject: (portal: string) => `Confirm it's you - ${portal} portal`,
    stepUpCode: (portal: string) => `here is your code to confirm an action on the ${portal} portal:`,
    stepUpExpires: (when: string) => `The code works once, until ${when}.`,
    stepUpIgnore: 'If you were not using the portal, tell your contact at once: someone may be using your access.',
    triesSubject: (portal: string) => `Wrong password many times - ${portal} portal`,
    triesWhat: (portal: string, tries: number) => `on a device that was signed in to the ${portal} portal as you, a wrong password was typed ${tries} times in a row. We signed that device out.`,
    triesYou: 'Was it you? Then sign in again: your password is still the same.',
    triesNotYou: 'Was it not you? Sign in, open Account, change the password and tell your contact: somebody may have a phone or computer of yours.',
  },
} as const

const paragraph = (text: string): string => `<p style="margin:0 0 12px">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`
const codeBlock = (code: string): string =>
  `<p style="margin:12px 0;font-size:28px;font-weight:bold;letter-spacing:6px;font-family:Consolas,Menlo,monospace">${escapeHtml(code)}</p>`
const button = (url: string, label: string): string =>
  `<p style="margin:16px 0"><a href="${escapeHtml(url)}" style="display:inline-block;padding:10px 16px;background:#1f4e79;color:#ffffff;text-decoration:none;border-radius:4px">${escapeHtml(label)}</a></p>`
const page = (inner: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#222222">${inner}</body></html>`

/** The subject, text and HTML of one portal mail. Throws on a code that is not six digits or a link that is not http(s). */
export function composePortalMail(input: PortalMailInput, context: PortalMailContext): PortalMail {
  const words = WORDS[context.locale]
  const footer = footerOf(context.company, context.privacyUrl, context.locale)
  const hello = words.hello(input.recipientName)
  if (input.template === 'auth.portal_tries_ended') {
    const said = [hello, words.triesWhat(input.portalName, input.tries), words.triesYou, words.triesNotYou]
    return { subject: words.triesSubject(input.portalName), text: [...said, footer.text].join('\n\n'), html: page(said.map(paragraph).join('') + footer.html) }
  }
  if (!/^\d{6}$/.test(input.code)) throw new Error('A portal mail carries a 6-digit code.')
  const when = formatExpiry(input.expiresAt, context.locale, context.timeZone)

  if (input.template === 'auth.portal_sign_in') {
    const link = safeUrl(input.link)
    if (!link) throw new Error('A portal sign-in mail needs an http(s) link.')
    const lead = words.signInCode(input.portalName)
    const expires = words.signInExpires(when)
    const text = [hello, lead, input.code, `${words.orLink}\n${link}`, expires, words.signInIgnore, footer.text].join('\n\n')
    const html = page(
      paragraph(hello) + paragraph(lead) + codeBlock(input.code) + paragraph(words.orLink) + button(link, words.button) + paragraph(link) + paragraph(expires) + paragraph(words.signInIgnore) + footer.html,
    )
    return { subject: words.signInSubject(input.portalName), text, html }
  }
  const lead = words.stepUpCode(input.portalName)
  const expires = words.stepUpExpires(when)
  const text = [hello, lead, input.code, expires, words.stepUpIgnore, footer.text].join('\n\n')
  const html = page(paragraph(hello) + paragraph(lead) + codeBlock(input.code) + paragraph(expires) + paragraph(words.stepUpIgnore) + footer.html)
  return { subject: words.stepUpSubject(input.portalName), text, html }
}
