import { monthLabel } from '../../accounting/periods'
import { formatExpiry } from '../../email/compose'
import type { Locale } from '../../email/rules'

/**
 * The mail that brings the labour consultant a payroll file (B-W2b-54; MES-274; GDPR art. 32; design people.payroll pop-up "Send
 * to the labour consultant"), pure: its subject and text, in Italian or English. No figure, no name and no attachment:
 * the file stays behind an expiring secure link (B-W2b-GF1: SECURE_FILE, an optional password given apart, the receipt) whose
 * downloads are logged. The link is a bearer key, so the text is made in
 * memory and sent at once: never stored, never in an answer, a receipt, an audit row, an event or a log.
 */

export interface PayrollLinkMail {
  readonly locale: Locale
  readonly companyName: string
  readonly month: string
  readonly number: string
  readonly revision: number
  readonly expiresAt: Date
  /** The clock of the company that sends it. */
  readonly timeZone: string
  readonly uses: number
  readonly message: string | null
  /** The layout is not confirmed yet: the consultant is asked to check it. */
  readonly notConfirmed: boolean
  /** B-W2b-GF1 (G212): the link has a password, given to the consultant another way: the mail says so (never the password). */
  readonly password: boolean
}

const TEXT = {
  it: {
    subject: (month: string, number: string, revision: number) => `Paghe ${month}: file per il consulente del lavoro (${number}${revision > 1 ? `, v${revision}` : ''})`,
    hello: 'Buongiorno,',
    left: (company: string, month: string) => `${company} vi invia il file paghe di ${month}. Potete scaricarlo da questa pagina:`,
    replaced: (revision: number) => `Questa versione (v${revision}) sostituisce quella precedente.`,
    terms: (when: string, uses: number) => `Il link funziona fino al ${when} e per ${uses} scaricamenti. Ogni scaricamento viene registrato.`,
    // B-W2b-GF1 (G212): a secure file — the password apart, the receipt on the page.
    password: 'Per aprirlo serve la password che vi diamo a parte: non la inviamo mai insieme al link.',
    receipt: 'Sulla pagina potete confermare di aver ricevuto il file.',
    check: 'Il tracciato è da confermare: diteci se va bene per il vostro programma.',
    private: 'Contiene dati personali: non inoltrate questo messaggio.',
  },
  en: {
    subject: (month: string, number: string, revision: number) => `Payroll ${month}: file for the labour consultant (${number}${revision > 1 ? `, v${revision}` : ''})`,
    hello: 'Hello,',
    left: (company: string, month: string) => `${company} sends you the payroll file of ${month}. You can download it on this page:`,
    replaced: (revision: number) => `This version (v${revision}) replaces the one before.`,
    terms: (when: string, uses: number) => `The link works until ${when}, for ${uses} downloads. Every download is logged.`,
    // B-W2b-GF1 (G212): a secure file — the password apart, the receipt on the page.
    password: 'It opens with the password we give you separately: we never send it with the link.',
    receipt: 'On the page you can confirm that you received the file.',
    check: 'The layout is still to be confirmed: please tell us whether it suits your software.',
    private: 'It holds personal data: please do not forward this message.',
  },
} as const

/** The mail's subject and text. */
export function payrollLinkMail(mail: PayrollLinkMail, url: string): { readonly subject: string; readonly body: string } {
  const words = TEXT[mail.locale]
  const month = monthLabel(mail.month, mail.locale)
  return {
    subject: words.subject(month, mail.number, mail.revision),
    body: [
      words.hello,
      ...(mail.message ? [mail.message] : []),
      `${words.left(mail.companyName, month)}\n${url}`,
      ...(mail.revision > 1 ? [words.replaced(mail.revision)] : []),
      ...(mail.notConfirmed ? [words.check] : []),
      words.terms(formatExpiry(mail.expiresAt, mail.locale, mail.timeZone), mail.uses),
      ...(mail.password ? [words.password] : []),
      words.receipt,
      words.private,
    ].join('\n\n'),
  }
}
