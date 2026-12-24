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
  INSTAGRAM: { name: 'Instagram', max: 1000, links: 'yes', contacts: true, files: NO_FILES('Add the file in Instagram.'), rule: 'only until 24 h after the buyer’s last words', adverts: false },
  MESSENGER: { name: 'Messenger', max: 2000, links: 'yes', contacts: true, files: NO_FILES('Add the file in Messenger.'), rule: 'only until 24 h after the buyer’s last words', adverts: false },
}

const word = (list: string) => new RegExp(`(?<![\\p{L}\\d])(?:${list})(?![\\p{L}\\d])`, 'iu')
const REVIEW = word('reviews?|feedback|recension[ei]|valutazion[ei]|bewertung(?:en)?|rezension(?:en)?|avis|évaluations?|commentaires?|reseñas?|valoraci(?:ón|ones)|opini(?:ón|ones)|stars?|stelle|sterne|étoiles|estrellas')
const REWARD = word('discount|coupon|voucher|refund(?:ed)?|free|gift|reward|cashback|rebate|money|sconto|buono|omaggio|gratis|gratuito|gratuita|regalo|rimborso|rimborsiamo|denaro|gutschein|rabatt|geschenk|kostenlos|erstattung|erstatten|geld|réduction|remise|cadeau|gratuit|gratuite|remboursement|bon d[’\']achat|descuento|cupón|reembolso|dinero|gratuita?')
const PUSH = word('5[- ]?stars?|five[- ]?stars?|positive (?:review|feedback)|good review|great review|recension[ei] positiv[ae]|(?:5|cinque) stelle|positive bewertung|(?:5|fünf) sterne|avis positif|(?:5|cinq) étoiles|reseña positiva|valoración positiva|(?:5|cinco) estrellas')
const CHANGE_REVIEW = /(?<!\p{L})(?:remove|change|update|edit|delete|rimuovere|togliere|modificare|cambiare|löschen|entfernen|ändern|supprimer|modifier|retirer|eliminar|cambiar|quitar)(?!\p{L})[^.!?\n]{0,40}(?<!\p{L})(?:review|feedback|recensione|bewertung|rezension|avis|reseña|valoración)(?!\p{L})/iu
const ADVERT = word('coupon|voucher|promo(?:tion)? code|discount code|codice sconto|buono sconto|gutschein(?:code)?|rabattcode|code promo|bon de réduction|cupón|código de descuento|newsletter')
const OFF_CHANNEL = word('whatsapp|telegram|our (?:own )?(?:web ?site|shop|store)|nostro (?:sito|negozio)|unsere[rnm]? (?:webseite|website|shop|onlineshop)|notre (?:site|boutique)|nuestr[ao] (?:web|tienda|sitio)')
const NEWS = word('is on its way|will leave shortly|has (?:been )?shipped|è (?:in viaggio|stato spedito|partito)|ist unterwegs|wurde versandt|est en route|a été expédiée?|está en camino|ha sido enviado')
const PART = /\{[a-z][a-z _]{1,30}\}/i
const HTML = /<\/?[a-z][a-z0-9]*(?:\s[^<>]*)?>/i
const EMOJI = /\p{Extended_Pictographic}/u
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

  if (rule.links !== 'yes') {
    const bad = linksOf(text).find((link) => rule.links === 'no' || !EBAY_ITEM.test(link))
    if (bad) add('LINK', 'block', rule.links === 'own' ? `${rule.name} refuses links to other sites. A link to an eBay item is fine.` : `${rule.name} refuses links. Take the link out.`, bad)
  }
  if (!rule.contacts) {
    if (hasMail(text)) add('MAIL', 'block', `${rule.name} refuses e-mail addresses. Take it out.`)
    if (hasPhone(text)) add('PHONE', 'block', `${rule.name} refuses phone numbers. Take it out.`)
  }
  if (rule.name === 'Amazon') {
    const important = /\[\s*(important|importante|wichtig)\s*\]/i.exec(text)
    if (important) add('IMPORTANT', 'block', `Take ${important[0]} out: it has no effect on Amazon and can cost the account.`, important[0])
    if (EMOJI.test(text)) add('EMOJI', 'warn', 'Amazon can refuse small pictures in a message.')
  }
  const html = HTML.exec(text)
  if (html && input.route !== 'EMAIL') add('HTML', 'block', `Take the code ${html[0]} out: the buyer would see it.`, html[0])

  const reward = REVIEW.test(text) ? REWARD.exec(text) : null
  if (reward) add('REVIEW_REWARD', 'block', 'A gift or money for a review is forbidden on every channel. Take one of the two out.', reward[0])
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

/**
 * An answer pasted from ChatGPT, Claude or Gemini, made ready for the box: without the quotes, the code fence, the bold
 * marks and the "Here is the answer:" line around it. The words themselves are never changed.
 */
export function cleanPaste(raw: string): string {
  let text = raw.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim()
  const fence = /^```[a-z]*\n([\s\S]*?)\n?```$/i.exec(text)
  if (fence) text = fence[1].trim()
  const lines = text.split('\n')
  if (lines.length > 1 && /^[^\n]{0,120}:$/.test(lines[0].trim()) && /answer|reply|message|draft|here is|here’s|here's|risposta|antwort|réponse|respuesta/i.test(lines[0])) text = lines.slice(1).join('\n').trim()
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/^>\s?/gm, '').trim()
  const quoted = /^["“«„](?:\s?)([\s\S]+?)(?:\s?)["”»“]$/.exec(text)
  if (quoted && !/["“”«»„]/.test(quoted[1])) text = quoted[1].trim()
  return text.replace(/\n{3,}/g, '\n\n')
}
