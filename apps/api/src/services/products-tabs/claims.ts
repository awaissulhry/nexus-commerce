/**
 * Does a text say something that nobody wrote into the product? The AI is told to use only the facts; this looks at its answer.
 *
 * It finds WORDS, not every lie: a claim that a law or a buyer takes seriously (waterproof, CE, leather, a norm, a number with
 * its unit), and a word the brand never uses. A claim that is not in the facts of the product stops until a person decides.
 * The person still reads every text. Pure.
 */
export interface Claim { /** `waterproof`, `number`, `norm`, `avoid`. */ id: string; /** As it stands in the text. */ word: string; english: string; /** What goes into the product when a person says "it is true"; null = nothing can be added. */ fact: string | null; why: 'FACT' | 'BRAND' }

/** One idea with its words in the languages of the markets: a German "wasserdicht" is backed by an Italian "impermeabile". */
const IDEAS: ReadonlyArray<{ id: string; english: string; fact: string; words: RegExp }> = [
  { id: 'waterproof', english: 'waterproof', fact: 'Impermeabile', words: /\b(?:wasserdicht|impermeabil|imperméabl|impermeabl|waterproof|waterdicht|vattentät|wodoszczeln)\p{L}*/giu },
  { id: 'water-repellent', english: 'water-repellent', fact: 'Idrorepellente', words: /\b(?:wasserabweisend|idrorepellent|déperlant|hidrófug|water[- ]?(?:repellent|resistant)|waterafstotend)\p{L}*/giu },
  { id: 'windproof', english: 'windproof', fact: 'Antivento', words: /\b(?:winddicht|antivento|coupe-vent|cortaviento|windproof)\p{L}*/giu },
  { id: 'breathable', english: 'breathable', fact: 'Traspirante', words: /\b(?:atmungsaktiv|traspirant|respirant|transpirabl|breathabl|ademend)\p{L}*/giu },
  { id: 'ce', english: 'CE certified', fact: 'Certificazione CE', words: /\b(?:CE)\b/gu },
  { id: 'leather', english: 'leather', fact: 'Pelle', words: /\b(?:(?:echt|rinds|ziegen|känguru)?leder(?!optik|imitat)|vera pelle|pelle (?:bovina|di)|in pelle|cuir|cuero|leather)\b/giu },
  { id: 'aramid', english: 'aramid fibre', fact: 'Fibra aramidica', words: /\b(?:kevlar|aramid|aramidic|aramide)\p{L}*/giu },
  { id: 'brand-fabric', english: 'a brand of fabric', fact: '', words: /\b(?:gore-?tex|cordura|d3o|softshell|thinsulate|primaloft)\b/giu },
  { id: 'reflective', english: 'reflective', fact: 'Riflettente', words: /\b(?:reflektierend|reflexstreifen|riflettent|rifrangent|réfléchissant|reflectant|reflectiv)\p{L}*/giu },
  { id: 'removable', english: 'removable', fact: 'Removibile', words: /\b(?:herausnehmbar|abnehmbar|removibil|staccabil|estraibil|amovibl|extraíbl|desmontabl|removabl|detachabl)\p{L}*/giu },
  { id: 'heated', english: 'heated', fact: 'Riscaldato', words: /\b(?:beheizt|beheizbar|riscaldat|chauffant|calefactabl|heated)\p{L}*/giu },
  { id: 'fireproof', english: 'fireproof', fact: 'Ignifugo', words: /\b(?:feuerfest|schwer entflammbar|ignifug|ignífug|flame[- ]retardant|fireproof)\p{L}*/giu },
  { id: 'airbag', english: 'airbag', fact: 'Airbag', words: /\bairbags?\b/giu },
  { id: 'touchscreen', english: 'touchscreen', fact: 'Touchscreen', words: /\b(?:touch ?screen|tactile|táctil)\p{L}*/giu },
  { id: 'made-in', english: 'where it is made', fact: '', words: /\b(?:made in \p{L}+|hergestellt in \p{L}+|prodotto in \p{L}+|fabriqué en \p{L}+|hecho en \p{L}+)/giu },
  { id: 'warranty', english: 'a warranty', fact: '', words: /\b(?:garantie|garanzia|garantía|warranty|guarantee)\p{L}*/giu },
  { id: 'natural', english: 'organic or natural', fact: '', words: /\b(?:biologic|bio-?baumwolle|organic|biologique|ecologic|umweltfreundlich|eco-?friendly|vegan)\p{L}*/giu },
  { id: 'best', english: 'the best', fact: '', words: /\b(?:der beste|die beste|das beste|il migliore|la migliore|le meilleur|la meilleure|el mejor|la mejor|the best|nr\. ?1|n\. ?1|no\. ?1)\b/giu },
]
const NORM = /\bEN[ -]?(?:ISO[ -]?)?(\d{3,5}(?:-\d+)?)/giu
/** A number that means something: 14 oz, 85 %, 30 °C, class AA, level 2. Counts like "2 pockets" are for the person's eye. */
const NUMBER = /(\d+(?:[.,]\d+)?)\s?(%|°\s?C?|oz|g\/m²|gsm|mm|cm|kg|g|ml|l|denier|d(?=\b)|grad|gradi|degrés|grados|degrees)(?![\p{L}\d])/giu
const CLASS = /\b(?:klasse|classe|clase|class|level|livello|niveau|nivel|stufe)\s+(AAA|AA|A|B|C|[12])\b/giu

const plain = (text: string) => text.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')
const number = (n: string) => n.replace(',', '.').replace(/\.0+$/, '')

/** `facts`: everything the product says about itself, in any language, as one text. `avoid`: words the brand never uses in this language. */
export function claimsIn(text: string, facts: string, avoid: readonly string[] = []): Claim[] {
  const body = plain(text), known = plain(facts), out = new Map<string, Claim>()
  const add = (claim: Claim) => { const key = `${claim.id}|${claim.word.toLowerCase()}`; if (!out.has(key)) out.set(key, claim) }
  for (const idea of IDEAS) {
    const words = [...new Set(body.match(idea.words) ?? [])]
    if (!words.length) continue
    // A fabric brand, a country and a "best" are backed only by the same words; an idea by the same idea in any language.
    const backed = idea.fact ? new RegExp(idea.words.source, idea.words.flags).test(known) : false
    for (const word of words) if (!backed && !known.toLowerCase().includes(word.toLowerCase())) add({ id: idea.id, word, english: idea.english, fact: idea.fact || word, why: 'FACT' })
  }
  const norms = new Set([...known.matchAll(NORM)].map((m) => m[1])), numbers = new Set([...known.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => number(m[0])))
  for (const m of body.matchAll(NORM)) if (!norms.has(m[1]) && ![...norms].some((n) => n.startsWith(`${m[1]}-`))) add({ id: 'norm', word: m[0], english: 'a norm', fact: m[0], why: 'FACT' })
  for (const m of body.matchAll(NUMBER)) if (!numbers.has(number(m[1]))) add({ id: 'number', word: m[0], english: 'a number', fact: m[0], why: 'FACT' })
  for (const m of body.matchAll(CLASS)) if (!new RegExp(`(?:^|[^\\p{L}\\d])${m[1]}(?![\\p{L}\\d])`, 'u').test(known)) add({ id: 'class', word: m[0], english: `class ${m[1]}`, fact: m[0], why: 'FACT' })
  for (const word of avoid) { const w = word.trim(); if (w && new RegExp(`(?<![\\p{L}\\d])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu').test(body)) add({ id: 'avoid', word: w, english: 'a word your brand never uses', fact: null, why: 'BRAND' }) }
  return [...out.values()]
}
