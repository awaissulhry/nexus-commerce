/**
 * The words of the page that a supplier opens from our mail. English, Italian and Chinese; under Italian and Chinese stands
 * the English line, so both sides read the same thing. Dates come with the words of the language. Pure: no React.
 */
export type PublicLang = 'en' | 'it' | 'zh'
export const LANGUAGES: ReadonlyArray<{ value: PublicLang; label: string }> = [{ value: 'en', label: 'English' }, { value: 'it', label: 'Italiano' }, { value: 'zh', label: '中文' }]
export const publicLang = (value: unknown): PublicLang => (value === 'it' || value === 'zh' ? value : 'en')
const LOCALE: Record<PublicLang, string> = { en: 'en-GB', it: 'it-IT', zh: 'zh-CN' }
export const localeOf = (lang: PublicLang) => LOCALE[lang]

/** An order's day has no hour: "14 Feb 2027" is the 14th for everybody. */
export const dayWords = (at: string, lang: PublicLang, year = true) => new Intl.DateTimeFormat(LOCALE[lang], { timeZone: 'UTC', day: 'numeric', month: lang === 'zh' ? 'long' : 'short', ...(year ? { year: 'numeric' as const } : {}) }).format(new Date(at))

/** "1.200" and "4.068,00 €" for an Italian supplier: there "1,200" is one and a bit. */
export const countWords = (n: number, lang: PublicLang) => new Intl.NumberFormat(LOCALE[lang], { useGrouping: true }).format(n)
export function moneyWords(cents: number, currency: string, lang: PublicLang): string {
  try { return new Intl.NumberFormat(LOCALE[lang], { style: 'currency', currency, currencyDisplay: 'narrowSymbol', useGrouping: true }).format(cents / 100) } catch { return `${countWords(cents / 100, lang)} ${currency}` }
}

const EN = {
  hello: 'Purchase order for you', by: 'We need it by', to: 'Send it to', pay: 'Payment', pieces: 'pieces', piece: 'piece', each: 'each', total: 'Total', note: 'Note', pdf: 'PDF', yourNumber: 'Your number', andSize: '+ size', notSet: 'Not set', free: 'Free of charge', notKnown: 'Not known',
  yes: 'Confirm', other: 'Other date', no: 'Decline', back: 'Back', askDate: 'When can you deliver?', sendDate: 'Confirm with this date', pickDate: 'Pick a day first', ref: 'Your order number (if you have one)',
  why: 'Why not?', weekdays: ['S', 'M', 'T', 'W', 'T', 'F', 'S'], lastMonth: 'Previous month', nextMonth: 'Next month',
  reasons: ['Material is sold out', 'Not enough time', 'Price is not right', 'Other reason'], sendNo: 'Send: we decline',
  changed: 'This order changed. Please look at it again and answer.',
  thanks: 'Thank you. The order is confirmed.', newDate: 'Thank you. You confirmed with another date.', yourDate: 'Your date', sees: '{company} sees your answer now. You can close this page.', change: 'Change my answer',
  noDone: 'You declined the order.', noSub: '{company} sees your reason now. They will write to you.',
  cancelled: 'This order is cancelled.', cancelledSub: 'Please do not make or send these goods.',
  received: 'The goods arrived. Thank you.', receivedSub: 'There is nothing more to do here.',
  old: 'This link is too old.', oldSub: 'Press the button and we send you a new one.', fresh: 'Send me a new link',
  replaced: 'There is a newer link.', replacedSub: 'Please use the link in our last mail.',
  freshSent: 'A new link is on its way to your mail.', freshAsked: '{company} knows it now and sends you a new link.',
  unknown: 'This link does not work.', unknownSub: 'Please ask the buyer for a new one.',
  loadFailed: 'The order did not load.', loadFailedSub: 'Check your internet and try again.', again: 'Try again',
  notSaved: 'Your answer did not arrive. Please press again.', refused: 'This is not possible for this order any more. Please write to the buyer.', moving: 'Goods of this order are on the way already. Please write to the buyer.', questions: 'Questions?', buyer: 'The buyer',
}
export type PublicWords = typeof EN
export type WordKey = Exclude<keyof PublicWords, 'reasons' | 'weekdays'>

export const WORDS: Record<PublicLang, PublicWords> = {
  en: EN,
  it: {
    hello: 'Un ordine per voi', by: 'Ci serve entro', to: 'Consegna a', pay: 'Pagamento', pieces: 'pezzi', piece: 'pezzo', each: 'al pezzo', total: 'Totale', note: 'Nota', pdf: 'PDF', yourNumber: 'Vostro codice', andSize: '+ taglia', notSet: 'Non indicato', free: 'Gratuito', notKnown: 'Non noto',
    yes: 'Conferma', other: 'Altra data', no: 'Rifiuta', back: 'Indietro', askDate: 'Quando potete consegnare?', sendDate: 'Conferma con questa data', pickDate: 'Prima scegliete un giorno', ref: 'Il vostro numero d’ordine (se c’è)',
    why: 'Perché no?', weekdays: ['D', 'L', 'M', 'M', 'G', 'V', 'S'], lastMonth: 'Mese prima', nextMonth: 'Mese dopo',
    reasons: ['Materiale esaurito', 'Troppo poco tempo', 'Il prezzo non è giusto', 'Altro motivo'], sendNo: 'Invia: rifiutiamo',
    changed: 'Questo ordine è cambiato. Guardatelo di nuovo e rispondete.',
    thanks: 'Grazie. L’ordine è confermato.', newDate: 'Grazie. Avete confermato con un’altra data.', yourDate: 'La vostra data', sees: '{company} vede ora la risposta. Potete chiudere la pagina.', change: 'Cambia la risposta',
    noDone: 'Avete rifiutato l’ordine.', noSub: '{company} vede ora il motivo e vi scriverà.',
    cancelled: 'Questo ordine è annullato.', cancelledSub: 'Non producete e non spedite questa merce.',
    received: 'La merce è arrivata. Grazie.', receivedSub: 'Qui non c’è altro da fare.',
    old: 'Questo link è scaduto.', oldSub: 'Premete il tasto: ne mandiamo uno nuovo.', fresh: 'Mandatemi un nuovo link',
    replaced: 'C’è un link più nuovo.', replacedSub: 'Usate il link della nostra ultima e-mail.',
    freshSent: 'Un nuovo link sta arrivando nella vostra posta.', freshAsked: '{company} ora lo sa e vi manda un nuovo link.',
    unknown: 'Questo link non funziona.', unknownSub: 'Chiedete un nuovo link al cliente.',
    loadFailed: 'L’ordine non si è caricato.', loadFailedSub: 'Controllate internet e riprovate.', again: 'Riprova',
    notSaved: 'La risposta non è arrivata. Premete di nuovo.', refused: 'Per questo ordine non è più possibile. Scrivete al cliente.', moving: 'La merce di questo ordine è già in viaggio. Scrivete al cliente.', questions: 'Domande?', buyer: 'Il cliente',
  },
  zh: {
    hello: '给您的采购订单', by: '交货日期', to: '送货地址', pay: '付款', pieces: '件', piece: '件', each: '每件', total: '合计', note: '备注', pdf: 'PDF', yourNumber: '您的货号', andSize: '+ 尺码', notSet: '未注明', free: '免费', notKnown: '未知',
    yes: '确认', other: '其他日期', no: '拒绝', back: '返回', askDate: '您什么时候可以交货？', sendDate: '按此日期确认', pickDate: '请先选择日期', ref: '您的订单号（如有）',
    why: '为什么拒绝？', weekdays: ['日', '一', '二', '三', '四', '五', '六'], lastMonth: '上个月', nextMonth: '下个月',
    reasons: ['材料缺货', '时间不够', '价格不对', '其他原因'], sendNo: '发送：我们拒绝',
    changed: '此订单已更改。请重新查看并答复。',
    thanks: '谢谢。订单已确认。', newDate: '谢谢。您已按其他日期确认。', yourDate: '您的日期', sees: '{company} 已收到您的答复。您可以关闭此页面。', change: '更改答复',
    noDone: '您已拒绝此订单。', noSub: '{company} 已收到您的原因，会与您联系。',
    cancelled: '此订单已取消。', cancelledSub: '请不要生产或发送这些货物。',
    received: '货物已收到。谢谢。', receivedSub: '您无需再做任何操作。',
    old: '此链接已过期。', oldSub: '请点击按钮获取新链接。', fresh: '发送新链接',
    replaced: '有一个更新的链接。', replacedSub: '请使用我们最后一封邮件中的链接。',
    freshSent: '新链接正在发送到您的邮箱。', freshAsked: '{company} 已得到通知，会给您发送新链接。',
    unknown: '此链接无效。', unknownSub: '请向买方索取新链接。',
    loadFailed: '订单未能加载。', loadFailedSub: '请检查网络后重试。', again: '重试',
    notSaved: '您的答复未送达。请再按一次。', refused: '此订单已无法这样操作。请写信给买方。', moving: '此订单的货物已在途中。请写信给买方。', questions: '有问题？', buyer: '买方',
  },
}

/** What goes to the buyer: the reason in English, then what the supplier wrote in their own words. */
export const reasonForBuyer = (index: number, note: string) => [index === EN.reasons.length - 1 && note.trim() ? '' : EN.reasons[index], note.trim()].filter(Boolean).join(': ')
