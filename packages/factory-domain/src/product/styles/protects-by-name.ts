import { foldWord } from '../../imports/cells'
import { ridingWear } from './protection'

/**
 * What the words of a product say about it, where its type says only "other": a back protector, a pair of boots or an airbag protects its rider
 * and has no type of its own here. The words decide nothing: they say what is asked first and named first, and that a "no" needs a reason. When in
 * doubt a product counts as one that protects: to ask once too often costs a press, to ask too little costs a rider.
 *
 * English, Italian, German, French, Spanish. Accents, capitals and signs are off before a word is compared ("Rückenprotektor" → ruckenprotektor),
 * and German writes the words as one, so its words are found inside a longer one.
 */

const folded = (text: string): string => foldWord(text).replace(/[^a-z0-9]+/g, ' ').trim()

// ---- goods that only name a garment ------------------------------------------------------------------------------------------------

/** The first word of a bag, a sticker, a spray …: "Borsa porta tuta", "Kit riparazione tuta", "Housse de combinaison". */
const GOODS_FIRST =
  /^((bors[ae]|borson[ei]|borsell[oi]|sacc(a|he|o|hi)|zain[oi]|marsupi[oi]?|custodi[ae]|bust[ae]|adesiv[oi]|stickers?|topp[ae]|patch(es)?|spray|crem[ae]|cera|detergent[ei]|shampoo|pulitore|lucido|tel[oi]|coprimoto|porta(casco|caschi|tuta|tute|stivali|chiavi|foglio|fogli)?|ganci[oi]?|appendi\w*|grucci[ae]|magnet[ei]|tazz[ae]|mugs?|bicchier[ei]|calendari[oi]?|poster|buono (regalo|sconto)|gift card|bags?|backpacks?|key ?(ring|chain)s?|wallets?|tasche|rucksack|aufkleber|reinigungs\w*|pflege\w*|schlusselanhanger|sac|housse|autocollants?|porte ?cles|bolsa|mochila|funda|pegatinas?|llavero)\b|(kit|set|kit di|kit de) (riparaz|pulizia|cura|manutenz|repair|clean|care|reparation|nettoyage|entretien|limpieza|reparacion))/
/** The last word of the pair: "suit bag", "Stiefeltasche". */
const GOODS_LAST =
  /\b(suits?|jackets?|gloves?|boots?|helmets?|trousers?|pants|vests?|leathers?|kombi|jacken|handschuh|stiefel|helm) ?(carry |travel |storage )?(bags?|sprays?|dryers?|driers?|hangers?|stickers?|cleaners?|covers?|care|holders?|racks?|cream|wax|polish|laces?|clips?|key ?(ring|chain)s?|stands?|(repair|cleaning|care) kits?|tasche|beutel|trockner|pflege|reiniger|halter|aufkleber|anhanger)\b/
/** Plain clothes, on which boots and suits are only printed ("T-shirt boots print"). */
const PLAIN_FIRST = /^(t ?shirts?|magliett[ae]|polo|felp[ae]|hoodies?|sweatshirts?|cappellin[oi]|caps?|beanies?|casquettes?|camisetas?|sudaderas?|gorras?)\b/

/** A bag, a sticker or a repair kit "for the suit" is no suit. */
export const goodsByName = (text: string): boolean => GOODS_FIRST.test(folded(text)) || GOODS_LAST.test(folded(text))

// ---- what protects -----------------------------------------------------------------------------------------------------------------

const BODY_PARTS = 'schien|spall|gomit|ginocch|petto|collo|fianch|anch|coccig|tibi|stinc|colp'
/** The thing itself is a protector ("Paraschiena per giacca", "Protettore spalla"), whatever it goes into. */
const PROTECTOR_ITSELF = new RegExp(
  `prote[ck]tor(s|es|en)?\\b|prote[ck]toren|protettor|\\b(protezion[ei]|protections?|proteccion(es)?)\\b|\\bpara ?(${BODY_PARTS})|\\binsert[oi]? (${BODY_PARTS})|ginocchier|gomitier|spallier|genouill|coudier|epaulier|\\bdorsales?\\b|protege (dos|genou|coude|epaule|tibia|poignet|hanche)|pare pierre|rodiller|\\bcoderas?\\b|espaldera|hombrera|(knee|elbow|shoulder|hip|chest|back|neck|spine|shin|roost|body) ?(guard|pad|brace|plate)|(rucken|knie|ell(en)?bogen|schulter|huft|brust|nacken|schienbein) ?(schutz|schoner|polster)`,
)
/** Armour, airbags, sliders, belts for the kidneys, and cloth that is made to protect; "protettivo" and "protective" say it of anything. */
const PROTECTS = /\b(prote[ct]t|air ?bags?|armou?r|pettorin|corpett|plastron|peto\b|collar(e|in) (cerv|protett)|collarin|kevlar|aramid|dyneema|armalite|saponett|impact|fascia lomb|cintura (renal|lomb)|kidney belt|ceinture lomb|faja lumb|hi ?vis|alta visib|haute visib|high visib|reflectan|deslizader)|airbag|aramid|slider|schleifer|nierengurt|schutz/
const FOOT_HEAD_HAND =
  /\b(stival|boots?\b|scarp[ae]\b|shoes?\b|sneaker|calzatur|casc(o|hi|os)\b|helmets?\b|casques?\b|guant|gants?\b|gloves?\b|chaussures?\b|baskets\b|bottes?\b|bottines?\b|zapat|botas?\b|botines?\b|calzado)|stiefel|handschuh|schuhe?\b|helme?\b/
const GARMENTS =
  /\b(giacc|giubb|jackets?\b|blouson|veste\b|chaquet|cazadora|tut[ae]\b|suits?\b|combinaison|mono (de\b|racing)|traje\b|pantal|trouser|pants\b|jeans?\b|vaquero|salopett|chaps\b|complet[oi]\b|due pezzi|two ?piece|gilet\b|vests?\b|chaleco|leathers\b)|jacken?\b|hosen?\b|kombi\b|weste\b|jeans\b/

/** How far into the words the protector stands; null: none is named. */
export const protectorAt = (text: string): number | null => PROTECTOR_ITSELF.exec(folded(text))?.index ?? null

/**
 * Its words name something that protects a rider. A bag stays a bag, unless it holds an airbag or comes WITH a protector ("Zaino con paraschiena");
 * a mug with a helmet on it stays a mug.
 */
export function protectsByName(text: string): boolean {
  const words = folded(text)
  if (/air ?bag/.test(words)) return true
  if (goodsByName(words)) return PROTECTOR_ITSELF.test(words.split(/ (?:con|with|mit|avec) /).slice(1).join(' '))
  if (PROTECTOR_ITSELF.test(words) || PROTECTS.test(words)) return true
  return !PLAIN_FIRST.test(words) && (FOOT_HEAD_HAND.test(words) || GARMENTS.test(words))
}

export interface NamedProduct {
  readonly productType: string
  readonly name: string
  /** Where the shop's own word for it is kept when its name is silent ("boots"). A whole sentence about it is no kind, and is not read. */
  readonly description?: string | null
}
const KIND_WORDS = 4
/** The shop's word in a description; null: none, or a text about the product. */
const kindIn = (description: string | null | undefined): string | null => (description != null && folded(description).split(' ').length <= KIND_WORDS ? description : null)
/** A kind as it is kept: the last part of a path ("Clothing > Riding boots"), four words at most. */
export const kindKept = (text: string): string => (text.split(/[>|/\\]/).at(-1) ?? '').trim().split(/\s+/).slice(-KIND_WORDS).join(' ').slice(0, 60)

/** It usually protects: riding clothing by its type, or its words name a protector, boots, an airbag, a helmet. */
export function usuallyProtects(product: NamedProduct): boolean {
  if (ridingWear(product.productType) || protectsByName(product.name)) return true
  const kind = kindIn(product.description)
  return kind !== null && !goodsByName(product.name) && protectsByName(kind)
}

/** What a list says beside the name, where only that tells that the product protects: "Race Pro (boots)". */
export const alsoCalled = (product: NamedProduct): { alsoCalled?: string } =>
  usuallyProtects(product) && !usuallyProtects({ productType: product.productType, name: product.name }) ? { alsoCalled: product.description! } : {}

/** What is asked together: riding clothing, then what protects by its words, then the rest. */
export const PROTECTION_GROUPS = ['RIDING', 'NAMED', 'REST'] as const
export type ProtectionGroup = (typeof PROTECTION_GROUPS)[number]
export const protectionGroup = (product: NamedProduct): ProtectionGroup => (ridingWear(product.productType) ? 'RIDING' : usuallyProtects(product) ? 'NAMED' : 'REST')
