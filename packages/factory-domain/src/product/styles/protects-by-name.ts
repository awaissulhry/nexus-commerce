import { foldWord } from '../../imports/cells'
import { ridingWear } from './protection'

/**
 * What the words of a product say about it, where its type says only "other": a back protector, a pair of boots or an airbag protects its rider
 * and has no type of its own here. The words decide nothing: they say what is asked first and named first, and that a "no" needs a reason. When in
 * doubt a product counts as one that protects: to ask once too often costs a press, to ask too little costs a rider.
 */

const folded = (text: string): string => foldWord(text).replace(/[^a-z0-9]+/g, ' ').trim()

/** Goods that only name a garment: the first word in Italian ("Borsa porta tuta", "Kit riparazione tuta"), the last of the pair in English ("suit bag"). */
const GOODS_FIRST =
  /^((bors[ae]|borson[ei]|borsell[oi]|sacc(a|he|o|hi)|zain[oi]|marsupi[oi]?|custodi[ae]|bust[ae]|adesiv[oi]|stickers?|topp[ae]|patch(es)?|spray|crem[ae]|cera|detergent[ei]|shampoo|pulitore|lucido|tel[oi]|coprimoto|porta(casco|caschi|tuta|tute|stivali|chiavi|foglio|fogli)?|ganci[oi]?|appendi\w*|grucci[ae]|magnet[ei]|tazz[ae]|mugs?|bicchier[ei]|calendari[oi]?|poster|buono (regalo|sconto)|gift card|bags?|backpacks?|key ?(ring|chain)s?|wallets?|tasche|rucksack|aufkleber|reinigungs\w*|pflege\w*|sac|housse|sac a dos|autocollants?|porte ?cles|bolsa|mochila|funda|pegatinas?|llavero)\b|(kit|set|kit di|kit de) (riparaz|pulizia|cura|manutenz|repair|clean|care|reparation|nettoyage|entretien|limpieza|reparacion))/
const GOODS_LAST =
  /\b(suits?|jackets?|gloves?|boots?|helmets?|trousers?|pants|vests?|leathers?|kombi|jacken|handschuh|stiefel|helm) ?(carry |travel |storage )?(bags?|sprays?|dryers?|driers?|hangers?|stickers?|cleaners?|covers?|care|holders?|racks?|cream|wax|stands?|(repair|cleaning|care) kits?|tasche|beutel|trockner|pflege|reiniger|halter|aufkleber)\b/
/** A bag, a sticker or a repair kit "for the suit" is no suit. An airbag's bag or spare part is never taken for one. */
export const goodsByName = (text: string): boolean => {
  const words = folded(text)
  return !/\bair ?bag/.test(words) && (GOODS_FIRST.test(words) || GOODS_LAST.test(words))
}

// English, Italian, German, French, Spanish; accents are off ("Rückenprotektor" → ruckenprotektor), and German writes the words as one.
const PROTECTORS =
  /(prote[ck]tor|protettor)|\b(prote[ct]t|protez|proteccion|schutz|para ?(schien|spall|gomit|ginocch|petto|collo|fianch|coccig|tibi|stinc|colp)|ginocchier|gomitier|spallier|pettorin|corpett|dorsal|collare cerv|collarin|air ?bag|armou?r|saponett|genouill|coudier|epaulier|plastron|rodiller|coder[ao]s?\b|espaldera|slider|(knee|elbow|shoulder|hip|chest|back|neck|spine|shin) ?(guard|pad|brace|plate|puck))|(rucken|knie|ellbogen|schulter|huft|brust|nacken)(schutz|polster|schleifer)/
const FOOT_HEAD_HAND =
  /\b(stival|boots?\b|scarp[ae]\b|shoes?\b|sneaker|calzatur|casc(o|hi|os)\b|helmet|casque|guant|gants?\b|gloves?\b|schuhe?\b|chaussure|bottes?\b|bottines?\b|zapat|botas?\b|botines?\b|calzado)|(stiefel|handschuh|motorradschuh)|\b\w*helme?\b/
const GARMENTS =
  /\b(giacc|giubb|jacket|blouson|veste\b|chaquet|cazadora|tut[ae]\b|suits?\b|combinaison|mono(s| de)\b|pantal|trouser|salopett|chaps\b|complet[oi]\b|due pezzi|two ?piece|gilet\b|chaleco|leathers\b)|(jacke\b|jacken\b|hosen?\b|kombi\b|lederkombi|weste\b)/

/** The thing itself is a protector ("Paraschiena per giacca", "Protettore spalla"), whatever it goes into; "protettivo" only says how something is. */
const PROTECTOR_ITSELF = /(prote[ck]tor(s|es|en)?\b|protettor)|\b(protezion[ei]\b|protections?\b|protecciones|para ?(schien|spall|gomit|ginocch|petto|collo|fianch|coccig|tibi|stinc|colp)|ginocchier|gomitier|spallier|genouill|coudier|dorsale|rodiller|espaldera|(knee|elbow|shoulder|hip|chest|back|neck|spine|shin) ?(guard|pad|brace|plate))|(rucken|knie|ellbogen|schulter|huft|brust|nacken)(schutz|polster)/
/** How far into the words the protector stands; null: none is named. */
export const protectorAt = (text: string): number | null => PROTECTOR_ITSELF.exec(folded(text))?.index ?? null

/** Its words name something that protects a rider. */
export function protectsByName(text: string): boolean {
  const words = folded(text)
  return !goodsByName(text) && (PROTECTORS.test(words) || FOOT_HEAD_HAND.test(words) || GARMENTS.test(words))
}

export interface NamedProduct {
  readonly productType: string
  readonly name: string
  /** A product that came from the shop keeps there what the shop calls it, when its name does not say it ("boots"). */
  readonly description?: string | null
}
/** It usually protects: riding clothing by its type, or its words name a protector, boots, an airbag, a helmet. */
export const usuallyProtects = (product: NamedProduct): boolean => ridingWear(product.productType) || protectsByName(product.name) || (product.description != null && !goodsByName(product.name) && protectsByName(product.description))

/** What a list says beside the name, where only that tells that the product protects: "Race Pro (boots)". */
export const alsoCalled = (product: NamedProduct): { alsoCalled?: string } =>
  product.description != null && product.description.length <= 120 && usuallyProtects(product) && !usuallyProtects({ productType: product.productType, name: product.name }) ? { alsoCalled: product.description } : {}

/** What is asked together: riding clothing, then what protects by its words, then the rest. */
export const PROTECTION_GROUPS = ['RIDING', 'NAMED', 'REST'] as const
export type ProtectionGroup = (typeof PROTECTION_GROUPS)[number]
export const protectionGroup = (product: NamedProduct): ProtectionGroup => (ridingWear(product.productType) ? 'RIDING' : usuallyProtects(product) ? 'NAMED' : 'REST')
