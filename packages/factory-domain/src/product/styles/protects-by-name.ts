import { foldWord } from '../../imports/cells'
import { ridingWear } from './protection'

/**
 * What the words of a product say about it, where its type says only "other": a back protector, a pair of boots or an airbag protects its rider
 * and has no type of its own here. Three answers, and the quick "no" is only for the second:
 *
 *   PROTECTS   riding clothing by its type, or a protective word anywhere in its name or its kind. It wins over every harmless one: "race suit with
 *              suit bag" is a suit, and "back protector bag" lands here too. Too strict costs a press, too soft costs a rider
 *   HARMLESS   no protective word, and the thing that is sold is surely harmless: a sticker or a mug, whatever is printed on it; a T-shirt, a cap or
 *              a bag only when EVERY other word of the name is a plain one too (a colour, a size, "cotton", "logo")
 *   UNSURE     everything else. No list of words is ever whole, so a word that nobody thought of is looked at by a person, never waved through.
 *              Hoodies, sweatshirts and leather are always here: riding clothes are sold under such names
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
  /prote[ck]t|protett|protez|schutz|panzer|schoner|\b(air ?bags?|armou?r|armatur|corazz|pettorin|corpett|plastron|peto\b|collarin|minerve|kevlar|aramid|dyneema|armalite|cordura|d3o|saponett|impact|imbottit|padd(ed|ing)|piastr|placc|coques?\b|insert|roost|goggles?\b|hi ?vis|alta visib|haute visib|high visib|reflect|reflekt|reflechi|rifrang|riflett|retro ?ref|visibil|sichtbar|leucht|fluo|luminesc|fosforesc|phosphoresc|reflectan|deslizader|abrasion|abrasione|dorsalin|catarifrang|crash|cheek pad|gonfiabil|inflatab|nomex|ignifug|fireproof|antitaglio|cut resist|rinforz|reinforc|reforzad|renforc|verstarkt)|airbag|aramid|slider|schleifer|nierengurt|warnweste/,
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

// ---- what is surely harmless --------------------------------------------------------------------------------------------------------

/** Things nobody wears: harmless when they are what is sold, whatever is printed on them. */
const THING =
  'stickers?|decals?|autocollants?|pegatinas?|tazz[ae]|mugs?|tasses?|tazas?|bicchier[ei]|borracc[ae]|posters?|affiches?|calendari[oi]?|calendars?|libr[oi]|books?|livres?|penn[ae]|pens?|quadern[oi]|notebooks?|cartolin[ae]|bandier[ae]|flags?|magnet[ei]?|magnets?|key ?(?:ring|chain|fob)s?|portachiavi|porta chiavi|porte ?cles|llaveros?|gift ?cards?|vouchers?|buon[oi] (?:regalo|sconto|acquisto)|cartes? cadeau|tarjetas? regalo|ombrell[oi]|umbrellas?|parapluies?|paraguas|asciugaman[oi]|towels?|telo mare|\\w*(?:aufkleber|schlusselanhanger|gutschein|regenschirm|handtuch|kalender)'
/** The thing is the first word of what is sold ("Tazza Speedster") or its last ("Race stickers"): "Checkered flag race top" is no flag. "Adesivi" also says how something sticks, so it counts only as the first. */
const IS_THING = new RegExp(`^(?:${THING}|adesiv[oi])\\b|\\b(?:${THING})(?: (?:\\d+\\w*|logo|team|pack|set))*$`)
/** Something is given with it: then the thing may be the gift, and what is sold is another word. */
const GIFT = /\b(incl|inkl|free\b|gratis\b|omaggio\b|offert|(de|in) regalo\b)/

/** T-shirts and caps, the plainest of what is worn: also a kind ("T-shirt") says it of a silent name. */
const PLAIN_CLOTHES = /\b(t ?shirts?|tees?|magliett[ae]|camisetas?|polo ?shirts?|polos?|cappell(o|i|in[oi])|berrett[oi]|caps?|beanies?|casquettes?|bonnets?|gorr[ao]s?)\b|\bmutzen?\b/g
/** What is worn or carried. */
const WORN_OR_CARRIED = new RegExp(
  `${PLAIN_CLOTHES.source}|\\b(calz[ae]|calzin[oi]|socks?|chaussettes?|calcetines|socken|sciarp[ae]|scarf|scarves|echarpes?|bufandas?|schals?|scaldacoll[oi]|bors[ae]|borson[ei]|sacc(a|he)|zain[oi]|zainett[oi]|marsupi[oi]?|bags?|backpacks?|bolsas?|mochilas?|sacs?( a dos)?|rucksack|portafogli[oa]?|wallets?|portefeuilles?|carteras?|geldborsen?|cintur[ae]|belts?)\\b`,
  'g',
)
/** Words that change nothing: colours, sizes, who it is for, cotton and wool, a season, a logo, a year, the small words between. Any longer number may be the one of a norm. */
const PLAIN_WORD =
  /^(\d{1,2}|(?:19|20)\d\d|\d+(x\d+|cm|mm|ml|l|g|pz|pcs|pack)|xx?s|x*[sml]|\dxl|ner[oai]|bianc(o|a|hi|he)|ross[oaie]|blu|verd[ei]|giall[oaie]|grigi[oae]?|marron[ei]|beige|aranci(o|one)|azzurr[oaie]|viola|rosa|black|white|red|blue|navy|green|yellow|gr[ea]y|brown|orange|pink|purple|schwarz|weiss|rot|blau|grun|gelb|grau|braun|noir|blanc|blanche|rouge|bleu|vert|jaune|gris|negr[oa]|blanc[oa]|roj[oa]|azul|verde|amarill[oa]|uomo|donna|bambin[oaie]|ragazz[oaie]|unisex|m[ae]ns?|wom[ae]ns?|kids?|boys?|girls?|herren|damen|kinder|homme|femme|enfant|hombre|mujer|nin[oa]s?|coton[ei]|cotton|baumwolle|algodon|lana|wool|wolle|laine|estiv[oaie]|invernal[ei]|estate|inverno|summer|winter|sommer|ete|hiver|verano|invierno|logo|logos|print|printed|stampa|stampat[oaie]|ricamat[oaie]|embroidered|bestickt|brode|team|basic|corta|corte|cort[oi]|maniche?|short|sleeves?|kurzarm|lungh[ei]|di|da|con|per|in|e|a|ed|il|la|with|and|for|the|of|mit|fur|und|avec|et|pour|de|du|des|para|y|set|paio|pack|taglia|size|colore|colou?r|made|up|sample|demo|test|prova)$/

/** What is sold stands before what comes with it: "Occhiali con custodia" are glasses, "Lederanzug und Aufkleber" is a suit, "Tazza con casco" is a mug. */
const soldThing = (text: string): string => folded(foldWord(text).split(/[+,&(/|;:]|\s[-–—]\s|\b(?:con|with|mit|avec|incl\w*|inkl\w*|plus|and|und|e|ed|et|y|w)\b/)[0] ?? '')
/** A thing is what is sold, and no gift beside something that nobody knows. */
const isThing = (text: string): boolean => !GIFT.test(folded(text)) && IS_THING.test(soldThing(text))
const onlyPlain = (words: string, known: RegExp): boolean => {
  const rest = words.replace(known, ' ')
  return rest !== words && rest.split(' ').every((word) => word === '' || PLAIN_WORD.test(word))
}

const ofWords = (text: string): ProtectionByName => {
  const words = folded(text)
  if (protective(words)) return 'PROTECTS'
  return isThing(text) || onlyPlain(words, WORN_OR_CARRIED) ? 'HARMLESS' : 'UNSURE'
}
/** A kind makes a silent name harmless only where it is a thing, a T-shirt or a cap: riding gear is sold in shops as "Belts" and "Underwear" too. */
const kindOfWords = (kind: string): ProtectionByName => {
  const words = folded(kind)
  if (protective(words)) return 'PROTECTS'
  return isThing(kind) || onlyPlain(words, PLAIN_CLOTHES) ? 'HARMLESS' : 'UNSURE'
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
  const said = kindOfWords(kind)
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
  return (pieces.find((piece) => kindOfWords(piece) === 'PROTECTS') ?? (own === 'UNSURE' ? pieces.find((piece) => kindOfWords(piece) === 'HARMLESS') : undefined) ?? '').slice(0, 60)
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
