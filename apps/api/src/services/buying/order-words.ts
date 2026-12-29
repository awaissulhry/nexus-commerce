/**
 * Buying — the words a supplier reads in a mail, in their language (English, Italian, Chinese). Pure.
 *
 * Under Italian and Chinese the same text stands in English, so both sides read the same thing. The PDF knows English and
 * Italian only: its letters have no Chinese, so a Chinese supplier gets the English PDF.
 */
export const ORDER_LANGUAGES = ['en', 'it', 'zh'] as const
export type OrderLanguage = (typeof ORDER_LANGUAGES)[number]
export const LANGUAGE_NAMES: Record<OrderLanguage, string> = { en: 'English', it: 'Italian', zh: 'Chinese' }
const LOCALES: Record<OrderLanguage, string> = { en: 'en-GB', it: 'it-IT', zh: 'zh-CN' }

const known = (value: unknown): OrderLanguage | null => (ORDER_LANGUAGES as readonly unknown[]).includes(value) ? (value as OrderLanguage) : null
/** The order's own language, else the supplier's, else by their country. */
export function languageOf(order: { language?: string | null } | null, supplier: { language?: string | null; country?: string | null } | null): OrderLanguage {
  const country = supplier?.country?.trim().toUpperCase()
  return known(order?.language) ?? known(supplier?.language) ?? (country === 'IT' ? 'it' : country && ['CN', 'TW', 'HK', 'MO'].includes(country) ? 'zh' : 'en')
}
export const pdfLanguage = (language: OrderLanguage): 'en' | 'it' => (language === 'it' ? 'it' : 'en')

export function moneyWords(cents: number, currency: string, language: OrderLanguage = 'en'): string {
  try {
    return new Intl.NumberFormat(LOCALES[language], { style: 'currency', currency, currencyDisplay: 'narrowSymbol', useGrouping: true }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`
  }
}
export const dayWords = (at: Date, language: OrderLanguage = 'en') => new Intl.DateTimeFormat(LOCALES[language], { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(at)

const ROBOT_NOTE = /^\(?(Auto-created by R\.6 cron|Draft by automation rule|Created by automation rule|Auto-generated from template|Merged from |Imported from CSV)/
/** The note as the supplier may read it. Orders made before 2026-12-24 carry a robot's own reason in it: that stays with us. */
export function noteForSupplier(notes: string | null | undefined): string | null {
  return (notes ?? '').split('\n').filter((line) => !ROBOT_NOTE.test(line.trim())).join('\n').trim() || null
}

export type MailKind = 'ORDER' | 'CHANGE' | 'CANCEL'
export interface MailFacts {
  kind: MailKind
  company: string
  contact: string | null
  number: string
  pieces: number
  totalCents: number
  currency: string
  /** The town of the warehouse, or of the other address. */
  city: string | null
  by: Date | null
  note: string | null
  /** Why it was cancelled, or what changed. */
  reason: string | null
  link: string
  linkDays: number
  withPdf: boolean
}

interface Words {
  subject: Record<MailKind, (f: MailFacts) => string>
  text: Record<MailKind, (f: MailFacts, day: string | null, money: string) => string>
  noteHead: string
  pdf: string
  noPdf: string
  button: Record<MailKind, string>
  until: (days: number) => string
}
const hello = (word: string, f: MailFacts) => (f.contact ? `${word} ${f.contact}` : word)
const WORDS: Record<OrderLanguage, Words> = {
  en: {
    subject: { ORDER: (f) => `Purchase order ${f.number} from ${f.company}`, CHANGE: (f) => `Changed: purchase order ${f.number} from ${f.company}`, CANCEL: (f) => `Cancelled: purchase order ${f.number} from ${f.company}` },
    text: {
      ORDER: (f, day, money) => `${hello('Hello', f)}, here is our order ${f.number}: ${f.pieces} ${f.pieces === 1 ? 'piece' : 'pieces'}${money ? `, ${money}` : ''}${f.city ? `, to our warehouse in ${f.city}` : ''}${day ? ` by ${day}` : ''}. Please open the link and press Confirm, or tell us another date. You do not need a login.`,
      CHANGE: (f, day, money) => `${hello('Hello', f)}, we changed our order ${f.number}. It is now: ${f.pieces} ${f.pieces === 1 ? 'piece' : 'pieces'}${money ? `, ${money}` : ''}${f.city ? `, to our warehouse in ${f.city}` : ''}${day ? ` by ${day}` : ''}. The older link does not work any more. Please open this link and press Confirm, or tell us another date.`,
      CANCEL: (f) => `${hello('Hello', f)}, we cancel our order ${f.number}. Please do not make or send these goods.${f.reason ? ` Reason: ${f.reason}` : ''}`,
    },
    noteHead: 'Note', pdf: 'The order is attached as a PDF.', noPdf: 'All lines stand on the page behind the link.',
    button: { ORDER: 'Open the order', CHANGE: 'Open the changed order', CANCEL: 'Open the order' }, until: (days) => `The link is good for ${days} days.`,
  },
  it: {
    subject: { ORDER: (f) => `Ordine di acquisto ${f.number} di ${f.company}`, CHANGE: (f) => `Modificato: ordine di acquisto ${f.number} di ${f.company}`, CANCEL: (f) => `Annullato: ordine di acquisto ${f.number} di ${f.company}` },
    text: {
      ORDER: (f, day, money) => `${hello('Buongiorno', f)}, ecco il nostro ordine ${f.number}: ${f.pieces} ${f.pieces === 1 ? 'pezzo' : 'pezzi'}${money ? `, ${money}` : ''}${f.city ? `, consegna a ${f.city}` : ''}${day ? ` entro il ${day}` : ''}. Aprite il link e premete Conferma, oppure indicate un’altra data. Non serve un login.`,
      CHANGE: (f, day, money) => `${hello('Buongiorno', f)}, abbiamo modificato il nostro ordine ${f.number}. Ora è: ${f.pieces} ${f.pieces === 1 ? 'pezzo' : 'pezzi'}${money ? `, ${money}` : ''}${f.city ? `, consegna a ${f.city}` : ''}${day ? ` entro il ${day}` : ''}. Il link precedente non funziona più. Aprite questo link e premete Conferma, oppure indicate un’altra data.`,
      CANCEL: (f) => `${hello('Buongiorno', f)}, annulliamo il nostro ordine ${f.number}. Vi preghiamo di non produrre e non spedire questa merce.${f.reason ? ` Motivo: ${f.reason}` : ''}`,
    },
    noteHead: 'Nota', pdf: 'L’ordine è allegato in PDF.', noPdf: 'Tutte le righe sono sulla pagina del link.',
    button: { ORDER: 'Apri l’ordine', CHANGE: 'Apri l’ordine modificato', CANCEL: 'Apri l’ordine' }, until: (days) => `Il link vale ${days} giorni.`,
  },
  zh: {
    subject: { ORDER: (f) => `${f.company} 采购订单 ${f.number}`, CHANGE: (f) => `已更改：${f.company} 采购订单 ${f.number}`, CANCEL: (f) => `已取消：${f.company} 采购订单 ${f.number}` },
    text: {
      ORDER: (f, day, money) => `${f.contact ? `${f.contact}，` : ''}您好，这是我们的订单 ${f.number}：${f.pieces} 件${money ? `，${money}` : ''}${f.city ? `，送至我们在 ${f.city} 的仓库` : ''}${day ? `，请在 ${day} 或之前交货` : ''}。请打开链接并点击“确认”，或告诉我们其他日期。无需登录。`,
      CHANGE: (f, day, money) => `${f.contact ? `${f.contact}，` : ''}您好，我们更改了订单 ${f.number}。现在为：${f.pieces} 件${money ? `，${money}` : ''}${f.city ? `，送至我们在 ${f.city} 的仓库` : ''}${day ? `，请在 ${day} 或之前交货` : ''}。旧链接已失效。请打开此链接并点击“确认”，或告诉我们其他日期。`,
      CANCEL: (f) => `${f.contact ? `${f.contact}，` : ''}您好，我们取消订单 ${f.number}。请不要生产或发送这些货物。${f.reason ? `原因：${f.reason}` : ''}`,
    },
    noteHead: '备注', pdf: '订单 PDF（英文）见附件。', noPdf: '所有明细都在链接页面上。',
    button: { ORDER: '打开订单', CHANGE: '打开更改后的订单', CANCEL: '打开订单' }, until: (days) => `链接有效期为 ${days} 天。`,
  },
}

/** A total of 0: only an order of which every line is free of charge goes out with it (line-price.ts). */
const FREE: Record<OrderLanguage, string> = { en: 'free of charge', it: 'gratuito', zh: '免费' }
/** The one text of the mail, without the link. `withMoney: false`: the same words without the total, for a page or a time line that people without the money right read too. */
export function mailText(f: MailFacts, language: OrderLanguage, withMoney = true): string {
  return WORDS[language].text[f.kind](f, f.by ? dayWords(f.by, language) : null, withMoney ? (f.totalCents ? moneyWords(f.totalCents, f.currency, language) : FREE[language]) : '')
}
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')

export function orderMail(f: MailFacts, language: OrderLanguage): { subject: string; text: string; html: string; body: string; english: string | null } {
  const w = WORDS[language]
  const body = mailText(f, language)
  const english = language === 'en' ? null : mailText(f, 'en')
  const extras = f.kind === 'CANCEL' ? [] : [f.withPdf ? w.pdf : w.noPdf, w.until(f.linkDays)]
  const text = [body, ...(f.note && f.kind !== 'CANCEL' ? [`${w.noteHead}: ${f.note}`] : []), f.link, ...extras, ...(english ? [`English: ${english}`] : []), f.company].join('\n\n')
  const p = (inner: string, style = '') => `<p style="margin:0 0 16px;${style}">${inner}</p>`
  const html = `<!doctype html><html lang="${language === 'zh' ? 'zh-CN' : language}"><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;overflow-wrap:anywhere;word-break:break-word;font-size:16px;line-height:1.5;color:#1a2230;max-width:600px;margin:0 auto;padding:24px">`
    + p(escape(body))
    + (f.note && f.kind !== 'CANCEL' ? p(`<b>${escape(w.noteHead)}:</b> ${escape(f.note)}`, 'white-space:pre-wrap;') : '')
    + p(`<a href="${escape(f.link)}" style="display:inline-block;background:#124b9f;color:#fff;padding:14px 24px;text-decoration:none;border-radius:8px;font-weight:600">${escape(w.button[f.kind])}</a>`)
    + (extras.length ? p(escape(extras.join(' ')), 'color:#5b6675;font-size:14px;') : '')
    + (english ? p(`English: ${escape(english)}`, 'color:#5b6675;font-size:14px;border-left:3px solid #d5dbe3;padding-left:12px;') : '')
    + p(`<a href="${escape(f.link)}" style="color:#124b9f;word-break:break-all">${escape(f.link)}</a>`, 'font-size:13px;')
    + p(escape(f.company), 'color:#5b6675;font-size:14px;')
    + '</body></html>'
  return { subject: w.subject[f.kind](f), text, html, body, english }
}
