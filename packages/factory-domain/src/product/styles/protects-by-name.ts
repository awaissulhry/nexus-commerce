import { foldWord } from '../../imports/cells'
import { ridingWear } from './protection'

/**
 * What the words of a product say about it, where its type says only "other": a back protector, a pair of boots or an airbag protects its rider
 * and has no type of its own here. Three answers, and the quick "no" is only for the second:
 *
 *   PROTECTS   riding clothing by its type, or a protective word anywhere in its name or its kind. It wins over every harmless one: "race suit with
 *              suit bag" is a suit, and "back protector bag" lands here too. Too strict costs a press, too soft costs a rider
 *   HARMLESS   a word that is surely harmless (a sticker, a mug, a T-shirt) and no protective one
 *   UNSURE     everything else. No list of words is ever whole, so a word that nobody thought of is looked at by a person, never waved through
 *
 * A "no" for PROTECTS and for UNSURE is a declaration: the right for it, and a reason. The words decide nothing by themselves.
 *
 * English, Italian, German, French, Spanish. Accents, capitals and signs are off before a word is compared ("Rückenprotektor" → ruckenprotektor),
 * and German writes the words as one, so its words are found inside a longer one.
 */
export const PROTECTION_ANSWERS = ['PROTECTS', 'HARMLESS', 'UNSURE'] as const
export type ProtectionByName = (typeof PROTECTION_ANSWERS)[number]

const folded = (text: string): string => foldWord(text).replace(/[^a-z0-9]+/g, ' ').trim()

// ---- words that protect ------------------------------------------------------------------------------------------------------------

/** The thing itself is a protector ("Paraschiena per giacca", "Protettore spalla"), whatever it goes into. */
const PROTECTOR_ITSELF =
  /prote[ck]tor(s|es|en)?\b|prote[ck]toren|protettor|\b(protezion[ei]|protections?|proteccion(es)?)\b|\bpara ?(schien|spall|gomit|ginocch|petto|collo|fianch|anch|coccig|tibi|stinc|colp|man)|\binsert[oi]? (schien|spall|gomit|ginocch|petto|fianch|anch)|ginocchier|gomitier|spallier|genouill|coudier|epaulier|\bdorsales?\b|protege (dos|genou|coude|epaule|tibia|poignet|hanche)|pare pierre|rodiller|\bcoderas?\b|espaldera|hombrera|(knee|elbow|shoulder|hip|chest|back|neck|spine|shin|roost|body) ?(guard|pad|brace|plate|insert|cup|puck)|(rucken|knie|ell(en)?bogen|schulter|huft|brust|nacken|schienbein|nieren) ?(schutz|schoner|polster|panzer)/

const PROTECTIVE: readonly RegExp[] = [
  PROTECTOR_ITSELF,
  // Armour, airbags, sliders, belts for the kidneys, cloth and norms that are made to protect.
  /prote[ck]t|protett|protez|schutz|panzer|schoner|\b(air ?bags?|armou?r|armatur|corazz|pettorin|corpett|plastron|peto\b|collarin|minerve|kevlar|aramid|dyneema|armalite|cordura|d3o|saponett|impact|imbottit|padd(ed|ing)|piastr|placc|coques?\b|insert|roost|goggles?\b|hi ?vis|alta visib|haute visib|high visib|reflect|rifletten|reflectan|deslizader|abrasion|abrasione)|airbag|aramid|slider|schleifer|nierengurt|warnweste/,
  /\b(ce|dpi|ppe|epi|psa)\b|\b(fascia|cintura|ceinture|faja|belt) (lomb|lumb|rena|rein|rinon|kidney)|kidney belt|\ben ?(iso ?)?(1621|13634|13594|17092|20471|343|14021|13158)|\b(ce|cat) (a{1,3}|ii?i?|level|livello|niveau)\b|\b(level|livello|niveau|nivel|liv|lvl) ?[123]\b|\ba{2,3}\b/,
  // Feet, head and hands.
  /\b(stival|boots?\b|scarp[ae]\b|scarponc|shoes?\b|sneaker|calzatur|casc(o|hi|os)\b|helmets?\b|casques?\b|guant|gants?\b|gloves?\b|chaussures?\b|baskets\b|bottes?\b|bottines?\b|zapat|botas?\b|botines?\b|calzado|portacasc|portatut|portastival)|stiefel|handschuh|schuhe?\b|helm/,
  // Clothes to ride in, also where the shop files them under something else.
  /\b(giacc|giubb|jackets?\b|blouson|veste\b|chaquet|cazadora|chiodo\b|tut[ae]\b|suits?\b|combinaison|mono\b|traje\b|pantal|trouser|pants\b|jeans?\b|denim|vaquero|salopett|chaps\b|complet[oi]\b|(due|un|one|two|[12]) ?(pezz|piece|pc)|gilet\b|vests?\b|chaleco|leathers\b|overalls?\b|racewear|softshell|bomber\b|joggers?\b|cargo\b|chinos?\b|leggings?\b)|jacken?\b|hosen?\b|kombi\b|weste\b|jeans\b|(ein|zwei)teiler|motorradhemd/,
  /\b(moto|motorrad|motorcycle|biker|riding|rider|racing) (camicia|felpa|hoodie|(over)?shirt|maglia|sweat|chemise|camisa|sudadera)\b|\b(camicia|felpa|hoodie|chemise|camisa|sweat|maglia|sudadera|shirt|halbschuhe|body) (tecnic[oa] )?(moto|motorrad|motorcycle|biker|riding|rider|racing)\b/,
  // A part of the body names what goes on it.
  /\b(schiena|spall[ae]|gomit[oi]|ginocchi[oa]?|fianc(o|hi)|anc(a|he)|petto|torace|coccige|tibi[ae]|colonna vertebrale|back|shoulders?|elbows?|knees?|hips?|chest|spine|shins?|coccyx|tailbone|epaules?|coudes?|genoux?|hanches?|poitrine|hombros?|codos?|rodillas?|espalda|caderas?|pecho)\b|rucken|schulter|knie|ellbogen|ellenbogen|huft|brust|steissbein|schienbein/,
]
const protective = (words: string): boolean => PROTECTIVE.some((pattern) => pattern.test(words))

// ---- words that are surely harmless ------------------------------------------------------------------------------------------------

const HARMLESS: readonly RegExp[] = [
  // Stickers, mugs, paper, small gifts.
  /\b(adesiv[oi]|stickers?|decals?|autocollants?|pegatinas?|vinil[ei]|tazz[ae]|mugs?|tasses?|tazas?|bicchier[ei]|borracc[ae]|bottles?|poster|posters?|affiches?|calendari[oi]?|calendars?|libr[oi]|books?|buch|livres?|penn[ae]|pens?|quadern[oi]|notebooks?|cartolin[ae]|bandier[ae]|flags?|magnet[ei]?|magnets?|key ?(ring|chain|fob)s?|portachiavi|porta chiavi|porte ?cles|llaveros?|lanyards?|spill[ae]|gift ?cards?|vouchers?|buon[oi] (regalo|sconto|acquisto)|carte cadeau|tarjetas? regalo|ombrell[oi]|umbrellas?|parapluies?|paraguas|asciugaman[oi]|towels?|telo mare)\b|aufkleber|schlusselanhanger|schlusselband|gutschein|regenschirm|handtuch|kalender/,
  // Plain clothes. With a word of armour, kevlar or riding in the name they never come here.
  /\b(t ?shirts?|tees?|magliett[ae]|camisetas?|polo|polos|polo ?shirts?|poloshirts?|felp[ae]|hoodies?|sweatshirts?|sweaters?|pullovers?|sweats?|sudaderas?|cappell(o|i|in[oi])|berrett[oi]|caps?|beanies?|hats?|casquettes?|bonnets?|gorr[ao]s?|calz[ae]|calzin[oi]|socks?|chaussettes?|calcetines|sciarp[ae]|scarves|scarf|echarpes?|bufandas?|scaldacoll[oi]|neck ?warmers?|canottier[ae]|tank ?tops?|boxers?|mutand[ae]|underwear|gonn[ae]|skirts?|pigiam[ai]|pyjamas?|cintur[ae] (in )?(pelle|cuoio|uomo|donna)|(leather )?belts?|cinturon(es)?)\b|kapuzenpullover|socken|mutze|gurtel|schal\b/,
  // Bags, wallets, covers, care.
  /\b(bors[ae]|borson[ei]|borsell[oi]|sacc(a|he|o|hi)|zain[oi]|zainett[oi]|marsupi[oi]?|custodi[ae]|bags?|backpacks?|bolsas?|mochilas?|sacs?|portafogli[oa]?|wallets?|portefeuilles?|carteras?|coprimoto|tel[oi]|covers?|housses?|fundas?|spray|crem[ae]|creams?|cremes?|cera|wax|detergent[ei]|cleaners?|shampoo|pulitor[ei]|lucid[oi]|polish|grass[oi]|olio|oil|kit (di )?(riparaz|pulizia|cura|manutenz)\w*|(repair|cleaning|care) kits?|grucci[ae]|hangers?|appendiabit[oi]|topp[ae]|patch(es)?|laces?|lacc[io]|zip|cerniere?|bottoni?|buttons?)\b|rucksack|tasche|beutel|geldborse|lederpflege|pflegemittel|kleiderbugel|kleidersack/,
]
const harmless = (words: string): boolean => HARMLESS.some((pattern) => pattern.test(words))

const ofWords = (text: string): ProtectionByName => {
  const words = folded(text)
  return protective(words) ? 'PROTECTS' : harmless(words) ? 'HARMLESS' : 'UNSURE'
}

// ---- a product ----------------------------------------------------------------------------------------------------------------------

export interface NamedProduct {
  readonly productType: string
  readonly name: string
  /** Where its kind is kept in a word ("boots", "T-shirt"). A whole sentence about it is no kind, and is not read. */
  readonly description?: string | null
}
const KIND_WORDS = 4
const kindIn = (description: string | null | undefined): string | null => (description != null && folded(description).split(' ').length <= KIND_WORDS ? description : null)

export function protectionByName(product: NamedProduct): ProtectionByName {
  if (ridingWear(product.productType)) return 'PROTECTS'
  const own = ofWords(product.name)
  const kind = kindIn(product.description)
  if (own === 'PROTECTS' || kind === null) return own
  const said = ofWords(kind)
  return said === 'PROTECTS' || own === 'UNSURE' ? said : own
}

/**
 * What the shop calls it, as it is kept beside a name that says less: of a path ("Motorcycle > Boots > Men") the last part that says something, of a
 * long one its first four words that do. Empty: it says no more than the name.
 */
export function kindKept(shopKind: string, name: string): string {
  const own = ofWords(name)
  const parts = shopKind.split(/[>|/\\;]/).map((part) => part.trim()).filter((part) => part !== '').reverse()
  const pieces = parts.flatMap((part) => {
    const words = part.split(/\s+/)
    return words.length <= KIND_WORDS ? [part] : words.slice(KIND_WORDS - 1).map((_, at) => words.slice(at, at + KIND_WORDS).join(' '))
  })
  if (own === 'PROTECTS') return ''
  return (pieces.find((piece) => ofWords(piece) === 'PROTECTS') ?? (own === 'UNSURE' ? pieces.find((piece) => ofWords(piece) === 'HARMLESS') : undefined) ?? '').slice(0, 60)
}

/** What a list says beside the name, where the kind says more than it: "Race Pro (boots)". */
export const alsoCalled = (product: NamedProduct): { alsoCalled?: string } =>
  product.description != null && protectionByName(product) !== protectionByName({ productType: product.productType, name: product.name }) ? { alsoCalled: product.description } : {}

/** What is asked together: riding clothing, what protects by its words, what is surely harmless, and what somebody has to look at. */
export const PROTECTION_GROUPS = ['RIDING', 'PROTECTS', 'UNSURE', 'HARMLESS'] as const
export type ProtectionGroup = (typeof PROTECTION_GROUPS)[number]
export const protectionGroup = (product: NamedProduct): ProtectionGroup => (ridingWear(product.productType) ? 'RIDING' : protectionByName(product))

// ---- its type, for the shop's file ---------------------------------------------------------------------------------------------------

const GOODS_FIRST =
  /^((bors[ae]|borson[ei]|borsell[oi]|sacc(a|he|o|hi)|zain[oi]|marsupi[oi]?|custodi[ae]|bust[ae]|adesiv[oi]|stickers?|topp[ae]|patch(es)?|spray|crem[ae]|cera|detergent[ei]|shampoo|pulitore|lucido|tel[oi]|coprimoto|porta(casco|caschi|tuta|tute|stivali|chiavi|foglio|fogli)?|ganci[oi]?|appendi\w*|grucci[ae]|magnet[ei]|tazz[ae]|mugs?|bags?|backpacks?|key ?(ring|chain)s?|tasche|rucksack|aufkleber|schlusselanhanger|sac|housse|autocollants?|porte ?cles|bolsa|mochila|funda|pegatinas?|llavero)\b|(kit|set|kit di|kit de) (riparaz|pulizia|cura|manutenz|repair|clean|care|reparation|nettoyage|entretien|limpieza|reparacion))/
const GOODS_LAST =
  /\b(suits?|jackets?|gloves?|boots?|helmets?|trousers?|pants|vests?|leathers?|kombi|jacken|handschuh|stiefel|helm) ?(carry |travel |storage )?(bags?|sprays?|dryers?|driers?|hangers?|stickers?|cleaners?|covers?|care|holders?|racks?|cream|wax|polish|laces?|clips?|key ?(ring|chain)s?|stands?|(repair|cleaning|care) kits?|tasche|beutel|trockner|pflege|reiniger|halter|aufkleber|anhanger)\b/

/** A bag, a sticker or a repair kit "for the suit" has not the type of a suit. A suit that comes with its bag has. */
export function goodsByName(text: string): boolean {
  const words = folded(text)
  if (GOODS_FIRST.test(words)) return true
  return GOODS_LAST.test(words) && !protective(words.replace(GOODS_LAST, ' '))
}
/** How far into the words a protector stands; null: none is named. */
export const protectorAt = (text: string): number | null => PROTECTOR_ITSELF.exec(folded(text))?.index ?? null
