/**
 * Returns — why it comes back, in ONE list of ours. Every channel has its own words (Amazon "APPAREL_TOO_SMALL", eBay "DOES_NOT_FIT",
 * Shopify "SIZE_TOO_SMALL" or a handle like "too-small", a person in any language). This file is the one place that reads them.
 *
 * Which way a size fits is decided by `returnFitDirection` (reviews/review-fit.ts), as in Insights and Reviews: "Too small" is the
 * same number on every page. A person's own choice (`Return.reasonId`) and a word a person put into the list (Rules › Reasons) win.
 *
 * Checked on the web on 24 December 2026: eBay's DOES_NOT_FIT (release notes of its Post-Order API) and Shopify's reasons (its enum
 * is on its way out, the definitions have handles). NOT confirmed: the full lists of Amazon and eBay. So an unknown word is
 * "Another reason", never a guess, and stands on the page Rules to be put into our list.
 */
import { REASONS, type ReasonId } from '@nexus/shared/returns'
import { returnFitDirection } from '../../reviews/review-fit.js'

/** A word as the list keeps it: small letters, one space. */
export const reasonWord = (reason: string | null | undefined): string => (reason ?? '').toLowerCase().replace(/^(?:cr|amz[- ]pg(?:[- ]app)?)[-_ ]/, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export const reasonKey = (channel: string, reason: string | null | undefined): string => `${channel.toUpperCase()}|${reasonWord(reason)}`

// The first line that fits decides; what is wrong with the goods stands before what the buyer wants.
const RULES: Array<[ReasonId, RegExp]> = [
  ['wrong', /wrong item|incorrect item|switcheroo|not the item|different item|articolo (?:sbagliat|errat)|(?:falsch\p{L}*|ander\p{L}*) (?:artikel|ware)|mauvais article|artículo equivocado/u],
  ['broken', /arrived damaged|damaged? (?:by|on|in|upon)|damaged|carrier|broken|rott[oa]|danneggiat|beschädigt|kaputt|abîmé|cassé|endommagé|dañad|rot[oa]\b/u],
  ['defect', /defect|faulty|not work|stopped working|difett|defekt|funktioniert nicht|défectueu|en panne|defectuos|no funciona/u],
  ['quality', /quality|not as (?:described|expected|advertised)|less than expected|qualità|qualität|minderwertig|qualité|calidad|materiale?\b/u],
  ['colour', /colou?r|farbe|couleur|colore/u],
  ['late', /\blate\b|too late|missed|delivery (?:date|promise)|in ritardo|troppo tardi|zu spät|trop tard|tarde/u],
  ['fit', /does not fit|doesn t fit|wrong size|\bfit\b|\bsize\b|taglia|größe|passt nicht|taille|talla/u],
  ['mind', /unwanted|no longer need|not needed|no need|chang\p{L}* (?:my|their|his|her)? ?mind|mistake|by accident|unauthori[sz]ed|better price|extra item|too many|no reason|found better|style|don t like|do not like|non (?:mi )?serve|ripensamento|recesso|non mi piace|nicht mehr|gefällt nicht|widerruf|plus besoin|rétract|changé d avis|ne (?:me )?plaît pas|ya no|no me gusta|desisti|exchange/u],
]

export interface ReasonInput { channel: string; reason: string | null; buyerComment?: string | null; reasonId?: string | null }
/** `own` = the words a person put into the list (ReturnSettings.reasonWords). */
export function reasonOf(input: ReasonInput, own: Readonly<Record<string, string>> = {}): ReasonId {
  if (input.reasonId && input.reasonId in REASONS) return input.reasonId as ReasonId
  const typed = own[reasonKey(input.channel, input.reason)]
  if (typed && typed in REASONS) return typed as ReasonId
  const way = returnFitDirection(input.reason, input.buyerComment)
  if (way === 'small' || way === 'large') return way
  const word = reasonWord(input.reason)
  if (!word || /^(?:amazon return|ebay return request|return|other|altro|unknown|none|undefined)$/.test(word)) {
    // The channel names no reason: the buyer's own words may.
    const said = reasonWord(input.buyerComment)
    return (said && RULES.find(([, rule]) => rule.test(said))?.[0]) || (/^(?:other|altro)$/.test(word) || said ? 'other' : 'none')
  }
  if (way === 'unclear') return 'fit'
  return RULES.find(([, rule]) => rule.test(word))?.[0] ?? 'other'
}
/** Is this word of a channel read by a rule of ours? Rules › Reasons shows the others. */
export const isKnownWord = (channel: string, reason: string | null): boolean => !reasonWord(reason) || reasonOf({ channel, reason }) !== 'other' || /^(?:other|altro)$/.test(reasonWord(reason))
