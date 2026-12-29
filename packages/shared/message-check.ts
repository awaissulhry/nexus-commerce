/**
 * Messages — may this text go out on this route? The page says it while a person types, the server asks again before the
 * send, and a saved automatic text is checked the same way. Pure; ONE list of rules for all of them.
 *
 * Block = it cannot go: too long, a link, phone or e-mail where the channel forbids it, a gap left open ([name], {size}),
 * something offered for a review, "[Important]" on Amazon. Warn = a person may still send it: another language than the
 * buyer's, words the channel does not like.
 *
 * "We will refund you today" and "Feel free to reply" pass: only a gift or money FOR A REVIEW is refused, that is both in
 * one text. (The old list for review requests, services/comms/message-lint.ts, refused the single words.)
 */
import { GAP, hasMail, hasPhone, linksOf } from './message-privacy.js'
import { guessLanguage, languageName } from './message-language.js'
import type { MessageRoute } from './messages.js'

export type CheckCode =
  | 'EMPTY' | 'TOO_LONG' | 'LINK' | 'MAIL' | 'PHONE' | 'GAP' | 'PART' | 'IMPORTANT' | 'HTML' | 'REVIEW_REWARD' | 'REVIEW_PUSH'
  | 'ADVERT' | 'NOT_A_QUESTION' | 'NEWS' | 'FILES' | 'LANGUAGE' | 'OFF_CHANNEL' | 'EMOJI'
export interface CheckIssue { code: CheckCode; level: 'block' | 'warn'; words: string; match?: string }

export interface RouteRule {
  name: string
  max: number
  /** no = none; own = only a link to an item on the same channel; yes = any. */
  links: 'no' | 'own' | 'yes'
  contacts: boolean
  files: { max: number; words: string }
  /** The short line under the write box. */
  rule: string
  /** Advertising is refused (a reason to lose the right to write). */
  adverts: boolean
}
const NO_FILES = (words: string) => ({ max: 0, words })
export const ROUTE_RULES: Record<MessageRoute, RouteRule> = {
  EBAY: { name: 'eBay', max: 2000, links: 'own', contacts: false, files: { max: 5, words: 'Up to 5 files' }, rule: 'no outside links, no phone, no e-mail', adverts: true },
  AMAZON: { name: 'Amazon', max: 2000, links: 'no', contacts: false, files: NO_FILES('Amazon takes no files with this question.'), rule: 'only a question about the order: no links, no phone, no e-mail', adverts: true },
  AMAZON_MAIL: { name: 'Amazon', max: 2000, links: 'no', contacts: false, files: NO_FILES('Amazon refuses files in an answer.'), rule: 'no links, no phone, no e-mail', adverts: true },
  EMAIL: { name: 'The e-mail', max: 5000, links: 'yes', contacts: true, files: { max: 5, words: 'Up to 5 files' }, rule: 'no advertising', adverts: false },
  ETSY: { name: 'Etsy', max: 2000, links: 'yes', contacts: false, files: NO_FILES('Add the file on Etsy.'), rule: 'copy, then paste it in Etsy', adverts: false },
  // Meta takes "less than 1,000" signs into Instagram and "fewer than 2,000" into Messenger (the pages are named in services/gateway/meta-messaging-rules.ts).
  INSTAGRAM: { name: 'Instagram', max: 999, links: 'yes', contacts: true, files: NO_FILES('Add the file in Instagram.'), rule: 'free for 24 h after the buyer’s last words, then only by hand', adverts: false },
  MESSENGER: { name: 'Messenger', max: 1999, links: 'yes', contacts: true, files: NO_FILES('Add the file in Messenger.'), rule: 'free for 24 h after the buyer’s last words, then only by hand', adverts: false },
  WHATSAPP: { name: 'WhatsApp', max: 4096, links: 'yes', contacts: true, files: NO_FILES('Add the file in WhatsApp.'), rule: 'copy, then paste it in WhatsApp', adverts: false },
}

const word = (list: string) => new RegExp(`(?<![\\p{L}\\d])(?:${list})(?![\\p{L}\\d])`, 'iu')
const REVIEW = word('reviews?|feedback|recension[ei]|valutazion[ei]|bewertung(?:en)?|rezension(?:en)?|avis|évaluations?|commentaires?|reseñas?|valoraci(?:ón|ones)|opini(?:ón|ones)|stars?|stelle|sterne|étoiles|estrellas')
/** A gift: never in one text with a review. */
const GIFT = word('discount|coupon|voucher|gift|reward|cashback|rebate|sconto|un buono|buon[oi] (?:sconto|regalo|acquisto|da|di)|omaggio|regalo|gutschein|rabatt|geschenk|réduction|remise|cadeau|bon d[’\']achat|descuento|cupón')
/** Words of every return: refused only when the money stands FOR the review. */
const MONEY = word('refund(?:ed)?|free|money|gratis|gratuit[oae]?|rimborso|rimborsiamo|rimborseremo|denaro|kostenlos|erstattung|erstatten|geld|remboursement|remboursons|reembolso|reembolsamos|dinero')
/** Words that only look like a review or like money: the check of a returned product, a card of the postman, "feel free". */
const NOT_MEANT = /(?<!\p{L})(?:feel free|avis de (?:passage|livraison|réception)|avis d[’']expédition|valutazione (?:del reso|della merce|del prodotto reso|del danno)|bewertung (?:der|ihrer) (?:rücksendung|retoure|ware)|évaluation (?:du retour|du produit retourné)|valoración (?:de la devolución|del producto devuelto))(?!\p{L})/giu
/** "Thank you for your feedback": said by itself it promises nothing. */
const THANKS = /(?<!\p{L})(?:thanks|thank you|grazie|danke|dank|merci|gracias)(?: (?:mille|very much|so much|schön|beaucoup))?,? (?:for|per|für|pour|por|de) (?:\p{L}+ ){0,3}(?:reviews?|feedback|recension[ei]|valutazion[ei]|bewertung(?:en)?|rezension(?:en)?|avis|commentaires?|reseñas?|valoraci(?:ón|ones)|opini(?:ón|ones))(?!\p{L})/giu
const FOR = word('for|per|für|pour|por|if|se|wenn|falls|si|when|once|quando|quand|cuando|after|dopo|nach|nachdem|après|después|and|then|e|poi|und|dann|et|puis|y|luego|exchange|cambio|échange')
/** Money and a review in ONE sentence with a word that ties them together. */
const paidReview = (text: string): string | null => {
  for (const sentence of text.split(/[.!?\n]+/)) {
    const money = REVIEW.test(sentence) ? MONEY.exec(sentence) : null
    if (money && FOR.test(sentence)) return money[0]
  }
  return null
}
const PUSH = word('5[- ]?stars?|five[- ]?stars?|positive (?:review|feedback)|good review|great review|recension[ei] positiv[ae]|(?:5|cinque) stelle|positive bewertung|(?:5|fünf) sterne|avis positif|(?:5|cinq) étoiles|reseña positiva|valoración positiva|(?:5|cinco) estrellas')
const CHANGE_REVIEW = /(?<!\p{L})(?:remove|change|update|edit|delete|rimuovere|togliere|modificare|cambiare|löschen|entfernen|ändern|supprimer|modifier|retirer|eliminar|cambiar|quitar)(?!\p{L})[^.!?\n]{0,40}(?<!\p{L})(?:review|feedback|recensione|bewertung|rezension|avis|reseña|valoración)(?!\p{L})/iu
const ADVERT = word('coupon|voucher|promo(?:tion)? code|discount code|codice sconto|buono sconto|gutschein(?:code)?|rabattcode|code promo|bon de réduction|cupón|código de descuento|newsletter')
const OFF_CHANNEL = word('whatsapp|telegram|our (?:own )?(?:web ?site|shop|store)|nostro (?:sito|negozio)|unsere[rnm]? (?:webseite|website|shop|onlineshop)|notre (?:site|boutique)|nuestr[ao] (?:web|tienda|sitio)')
const NEWS = word('is on its way|will leave shortly|has (?:been )?shipped|è (?:in viaggio|stato spedito|partito)|ist unterwegs|wurde versandt|est en route|a été expédiée?|está en camino|ha sido enviado')
const PART = /\{[a-z][a-z _]{1,30}\}/i
const HTML = /<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?>/i
const EMOJI = /\p{Extended_Pictographic}/u
/** Instagram counts bytes too, at most 1,000: "è" is 2 and a small picture is 4. */
const INSTAGRAM_BYTES = 1000
const bytesOf = (text: string): number => [...text].reduce((sum, sign) => { const code = sign.codePointAt(0)!; return sum + (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4) }, 0)
const EBAY_ITEM = /^https?:\/\/(?:www\.)?ebay\.(?:it|de|fr|es|co\.uk|com|ie|nl|at|be|ch|pl)\/(?:itm|p)\/[^\s]*$/i

export interface CheckInput {
  text: string
  route: MessageRoute
  /** The language the buyer reads; null = not known (no language warning then). */
  language?: string | null
  /** How many files go with it. */
  files?: number
  /** We start the talk, the buyer did not write first (the automatic messages and a first message). */
  proactive?: boolean
  /** The order's own numbers (order, parcel, item): never taken for a phone number. */
  keep?: readonly (string | null | undefined)[]
}

/** Every reason this text should not go out like this; an empty list = OK. */
export function checkMessage(input: CheckInput): CheckIssue[] {
  const rule = ROUTE_RULES[input.route]
  const text = input.text ?? ''
  const issues: CheckIssue[] = []
  const add = (code: CheckCode, level: CheckIssue['level'], words: string, match?: string | null) => issues.push({ code, level, words, ...(match ? { match } : {}) })
  if (!text.trim()) return [{ code: 'EMPTY', level: 'block', words: 'Write an answer first.' }]

  const gap = GAP.exec(text)
  if (gap) add('GAP', 'block', `Fill in ${gap[0]} first.`, gap[0])
  const part = PART.exec(text)
  if (part) add('PART', 'block', `Fill in ${part[0]} first.`, part[0])
  if (text.length > rule.max) add('TOO_LONG', 'block', `${(text.length - rule.max).toLocaleString('en-GB')} signs too long for ${rule.name}: ${rule.max.toLocaleString('en-GB')} is the most.`)
  else if (input.route === 'INSTAGRAM' && bytesOf(text) > INSTAGRAM_BYTES) add('TOO_LONG', 'block', 'A little too long for Instagram: letters like è count double there, small pictures four times. Make it shorter.')

  if (rule.links !== 'yes') {
    // The channel's own name ("look on amazon.it") leads nobody away.
    const own = rule.links === 'own' ? /^ebay\.[a-z.]{2,6}$/i : /^amazon\.[a-z.]{2,6}$/i
    const bad = linksOf(text).find((link) => !own.test(link) && (rule.links === 'no' || !EBAY_ITEM.test(link)))
    if (bad) add('LINK', 'block', rule.links === 'own' ? `${rule.name} refuses links to other sites. A link to an eBay item is fine.` : `${rule.name} refuses links. Take the link out.`, bad)
  }
  if (!rule.contacts) {
    if (hasMail(text)) add('MAIL', 'block', `${rule.name} refuses e-mail addresses. Take it out.`)
    if (hasPhone(text, input.keep)) add('PHONE', 'block', `${rule.name} refuses phone numbers. Take it out.`)
  }
  if (rule.name === 'Amazon') {
    const important = /\[\s*(important|importante|wichtig)\s*\]/i.exec(text)
    if (important) add('IMPORTANT', 'block', `Take ${important[0]} out: it has no effect on Amazon and can cost the account.`, important[0])
    if (EMOJI.test(text)) add('EMOJI', 'warn', 'Amazon can refuse small pictures in a message.')
  }
  const html = HTML.exec(text)
  if (html && input.route !== 'EMAIL') add('HTML', 'block', `Take the code ${html[0]} out: the buyer would see it.`, html[0])

  const meant = text.replace(NOT_MEANT, ' ')
  const plain = meant.replace(THANKS, ' ')
  const reward = REVIEW.test(meant) ? GIFT.exec(meant)?.[0] ?? paidReview(plain) : null
  if (reward) add('REVIEW_REWARD', 'block', 'A gift or money for a review is forbidden on every channel. Take one of the two out.', reward)
  else if (REVIEW.test(plain) && MONEY.test(plain)) add('REVIEW_REWARD', 'warn', 'A review and money stand in one text. Read it again: never give money for a review.')
  const push = PUSH.exec(text) ?? CHANGE_REVIEW.exec(text)
  if (push) add('REVIEW_PUSH', 'block', 'Never ask for a good review, or to change one. Ask only for an honest one.', push[0])
  if (rule.adverts) {
    const advert = ADVERT.exec(text)
    if (advert && !reward) add('ADVERT', 'block', `${rule.name} forbids advertising in a message to a buyer.`, advert[0])
    const outside = OFF_CHANNEL.exec(text)
    if (outside) add('OFF_CHANNEL', 'warn', `${rule.name} does not like it when a shop leads a buyer away. Take it out if you can.`, outside[0])
  }
  if (input.route === 'AMAZON') {
    if (!text.includes('?')) add('NOT_A_QUESTION', 'block', 'Amazon lets a shop start only with a question about the order.')
    const news = input.proactive !== false ? NEWS.exec(text) : null
    if (news) add('NEWS', 'block', 'Amazon forbids shipping news in a message: Amazon sends them itself.', news[0])
  }
  if ((input.files ?? 0) > rule.files.max) add('FILES', 'block', rule.files.max === 0 ? rule.files.words : `At most ${rule.files.max} files.`)

  if (input.language) {
    const seen = guessLanguage(text)
    if (seen && seen !== input.language) add('LANGUAGE', 'warn', `This looks like ${languageName(seen)}. The buyer reads ${languageName(input.language)}.`)
  }
  return issues
}

/** The first thing that stops it; null = it may go. */
export const blockOf = (issues: readonly CheckIssue[]): CheckIssue | null => issues.find((issue) => issue.level === 'block') ?? null

const ANSWER_WORD = 'answer|reply|response|message|draft|translation|risposta|messaggio|traduzione|bozza|antwort|nachricht|entwurf|übersetzung|réponse|message|traduction|respuesta|mensaje|traducción'
/** The AI's own first line: "Here is the answer:", "Ecco la risposta:", "Reply (Italian):". A line to the buyer ("Dear Marco, here is the answer to your question:") stays. */
const AI_LINE = new RegExp(`^(?!.*(?:question|domanda|frage|pregunta|to your (?!buyer|customer|client)|all?a? su[aoe]|auf ihre|à votre|a su ))(?:(?:(?:sure|certainly|of course|certo|certamente|natürlich|gerne|bien sûr|claro)[,!.]?\\s+)?(?:here(?:['’]s| is| are)|ecco|hier ist|voici|aquí (?:tienes|tiene|está))\\s[^\\n]{0,60}?)?(?:${ANSWER_WORD})(?:\\s[^\\n:,]{0,60})?:$`, 'iu')

/**
 * An answer pasted from ChatGPT, Claude or Gemini, made ready for the box: without the quotes, the code fence, the bold
 * marks and the "Here is the answer:" line around it. The words themselves are never changed.
 */
export function cleanPaste(raw: string): string {
  let text = raw.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim()
  const fence = /^```[a-z]*\n([\s\S]*?)\n?```$/i.exec(text)
  if (fence) text = fence[1].trim()
  const lines = text.split('\n')
  if (lines.length > 1 && AI_LINE.test(lines[0].trim())) text = lines.slice(1).join('\n').trim()
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/^>\s?/gm, '').trim()
  const quoted = /^["“«„](?:\s?)([\s\S]+?)(?:\s?)["”»“]$/.exec(text)
  if (quoted && !/["“”«»„]/.test(quoted[1])) text = quoted[1].trim()
  return text.replace(/\n{3,}/g, '\n\n')
}
