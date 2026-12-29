/**
 * Messages — what a buyer's answer to "is this the right size?" says, by plain word rules in Italian, German, French,
 * Spanish and English. It reads the buyer's OWN words, never a translation. Pure.
 *
 *   RIGHT     "Sì, la M va bene" — the ordered size is right. Only when EVERY word is a known word of a plain yes: this answer
 *             may release a parcel. "La taglia non va bene", "sì ma …", a question, any word the list does not know: no.
 *   OTHER     "Meglio la L, grazie" — another size, with its name when it is said ("a bigger one" has none).
 *   QUESTION  "Is the L better for 1.84 m?" — they ask, nothing is decided.
 *   UNCLEAR   anything else, and a person reads it. Never a guess: two other sizes, a "maybe", a "not", a cancel.
 *
 * It decides nothing by itself: a person always confirms (size card). A single letter counts only as a word of its own:
 * "la L" is a size, "l'ordine", "1,84 m", "L. Rossi", "peso 52" and "via Roma 52" are not.
 */
export type SizeAnswerKind = 'RIGHT' | 'OTHER' | 'QUESTION' | 'UNCLEAR'
export interface SizeAnswer { kind: SizeAnswerKind; size?: string; by: 'RULE' }
export interface SizeAnswerInput {
  text: string
  language?: string | null
  /** The size (or sizes) on the order. */
  ordered: string | readonly string[]
  /** Every size this product has, as it writes them. */
  sizes: readonly string[]
}

const ALIAS: Record<string, string> = { '3XS': 'XXXS', '2XS': 'XXS', '2XL': 'XXL', '3XL': 'XXXL', '4XL': 'XXXXL', '5XL': 'XXXXXL' }
const LONG: Record<string, string> = { small: 'S', medium: 'M', media: 'M', large: 'L' }
const key = (size: string) => { const up = size.trim().replace(/\s+/g, ' ').toUpperCase(); return ALIAS[up] ?? up }
const words = (list: string) => new RegExp(`(?<![\\p{L}\\d])(?:${list})(?![\\p{L}\\d])`, 'iu')

/** The words that say yes. */
const YES = new Set((
  'si sì ok okay okey bene benissimo perfetto perfetta giusto giusta corretto corretta confermo confermata confermato esatto esatta super top ' +
  'yes yep yeah right correct fine good perfect confirmed ' +
  'ja jawohl gut richtig passt stimmt korrekt genau perfekt bestätige bestätigt ' +
  'oui bon bonne parfait parfaite exact exacte correct correcte convient confirme confirmé confirmée ' +
  'sí correcto correcta vale bien perfecto perfecta exacto confirmo confirmado confirmada').split(' '))
/** The words that may stand beside a yes and change nothing: greetings, thanks, "the size", "you can ship it". */
const BESIDE = new Set((
  'va vanno la il lo le è questa quella taglia taglie misura mia mio di del della tutto così pure può potete procedere procedete spedire spedite spedisca inviare inviate mandare mandate ordine ordinato ordinata scelta grazie mille tante molte per me mi favore cortesia buongiorno buonasera ciao salve gentili gentile cordiali saluti buona buon giornata serata lavoro a presto e ' +
  'the size is it that this my i for me you thank thanks very much so please hello hi dear all as ordered order chosen ship send go ahead with and best kind regards have nice day a ' +
  'die das der den es ist so größe groesse grösse meine mir mich ich bitte danke dank vielen schön schöne sehr hallo guten tag morgen abend alles versenden senden schicken sie wie bestellt bestellung lassen und mit freundlichen grüßen grüsse gruß liebe viele grüße schon mfg ' +
  'je est cette ce ça taille merci beaucoup bonjour bonsoir vous pouvez expédier envoyer mon moi les et tout très accord cordialement journée soirée il plaît plait svp commande commandée commandé comme pour ' +
  'el esta este está talla gracias muchas muchos hola buenos días buenas tardes todo así pueden puede enviar envíen enviarlo pedido pedida por y un saludo saludos muy de acuerdo como con').split(' '))
/** Little pictures that say yes, or nothing. Any other one is a doubt. */
const KIND_PICTURES = /[👍👌✅☑✔🙂😊😀😃😄😁😉🙏❤🧡💛💚💙]|[\u{1F3FB}-\u{1F3FF}\uFE0F\u200D]/gu
const NOT = /(?<!\p{L})(?:non|not|no|nicht|kein[e]?|pas|invece (?:di|della|del)|al posto (?:di|della|del)|anzich[eé]|instead of|rather than|(?:an)?statt|anstelle|au lieu (?:de|du)|en vez de|en lugar de)(?:\s+(?:il|lo|la|le|the|a|die|der|den|das|einer?|de|du|una?|el|in|en|size|taglia|größe|taille|talla|is|è|es|ist)){0,3}\s*$/iu
const ORDERED = /(?<!\p{L})(?:ordinat[oa]|ordered|bestellt(?:e)?|command[ée]e?|pedid[oa]|pedí|preso|bought|gekauft|acheté|comprad[oa])(?:\s+(?:il|la|the|a|die|der|una?|size|taglia|größe|taille|talla|in|en|le|el)){0,3}\s*$/iu
const SOMETIMES = words('forse|magari|maybe|perhaps|sometimes|usually|normally|vielleicht|manchmal|normal(?:erweise)?|meistens|peut-être|parfois|normalement|d[’\']habitude|quizás?|a veces|normalmente|di solito|a volte|oppure|or|oder|ou|tra|between|zwischen|entre')
const CANCEL = words('annull\\p{L}*|cancel\\p{L}*|stornier\\p{L}*|storno|annuler\\p{L}*')
/** "not" in five languages: what stands behind it in the same part of the sentence is no wish. */
const NEGATION = /(?<![\p{L}\d])(?:non|not|no|never|(?:do|does|is|wo|ca|are|would)n[’']?t|cannot|nicht|kein\p{L}*|nie|pas|jamais|mai|nunca|nessun\p{L}*|senza|ohne|sans|sin|without)(?![\p{L}\d])/iu
/** Where a new thought starts: "non la M, MA la L". */
const BREAK = /[,.;:!?\n]|(?<!\p{L})(?:ma|però|but|however|sondern|aber|mais|pero|sino|quindi|allora|so|also|donc|entonces)(?!\p{L})/giu
const BREAK_ONE = new RegExp(BREAK.source, 'iu')
/** "la L, se non è un problema": this "not" is politeness. */
const IF = /(?<!\p{L})(?:se|if|wenn|falls|si|s[’']il)(?!\p{L}).*$/isu
/** "se non c'è, va bene la M": this "not" is about the other size. */
const IF_NOT = /(?<!\p{L})(?:se|if|wenn|falls|si)\s+(?:non|not|nicht|no|pas)\s+\S+/iu
/** "Please send the right size", "correct the size": a yes-word that asks for something. */
const ASKS_FOR_IT = /(?<!\p{L})(?:mandar\p{L}*|mandat\p{L}*|spedi\p{L}*|invi\p{L}*|send|ship|envoy\p{L}*|expédi\p{L}*|envi\p{L}*|schick\p{L}*|send\p{L}*|versend\p{L}*)\s[^,.;:!?\n]{0,40}(?<!\p{L})(?:giust[oa]|corrett[oa]|esatt[oa]|right|correct|good|bonne|correcte|exacte|correcta|exacta)(?!\p{L})|(?<!\p{L})correct\s+(?:the|my|this|it)(?!\p{L})/iu
const BIGGER = words('più (?:grande|piccol[oa]|larg[oa]|strett[oa])|bigger|larger|smaller|size (?:up|down)|größer\\p{L}*|kleiner\\p{L}*|plus (?:grande?|petite?)|más (?:grande|pequeñ[oa])|troppo (?:grande|piccol[oa]|larg[oa]|strett[oa]|cort[oa]|lung[oa])|too (?:big|large|small|tight|wide|long|short)|zu (?:groß|gross|klein|eng|weit|lang|kurz)|trop (?:grande?|petite?|serrée?|large|longue?|courte?)|demasiado (?:grande|pequeñ[oa]|estrech[oa]|anch[oa])')
const WRONG = words('sbagliat[oa]|wrong|falsch|mauvaise|erron[eé]e?|equivocad[oa]')
/** A number behind one of these is a weight, a height, an age or a house number, never a size. */
const NO_SIZE_BEFORE = /(?<!\p{L})(?:(?:pes[oa]|pesare|weigh\p{L}*|wieg\p{L}*|gewicht|pèse|poids|alt[oa]|altezza|height|mesure|mido|kg|cm|al numero|en el número|n[°º.]|nr\.?|civico|tel\.?|telefono|phone|età|age|cap|plz)(?:\s+(?:è|e|is|ist|est|es|di|al|circa|about|etwa|ca\.?|ungefähr|environ|unos))*|(?:via|viale|piazza|corso|strada|rue|avenue|calle|\p{L}*stra(?:ß|ss)e|\p{L}*str\.)(?:\s+\p{L}[\p{L}.’']*){0,4})[\s:,]*$/iu
/** … and a number before one of these is a house number. */
const NO_SIZE_AFTER = /^\s*(?:di\s+|in\s+|de\s+(?:la\s+)?)?(?:via|viale|piazza|corso|strada|rue|avenue|calle|street|road)(?!\p{L})/iu
/** "L. Rossi": an initial. "Meglio la L. Grazie" is a size and a new sentence. */
const INITIAL_AFTER = /^\.\s*(?!(?:grazie|danke|merci|gracias|thanks?|saluti|cordiali|buon\p{L}*|ciao|la|il|è|sono|ho|vorrei|bitte|ich|die|das|je|c|please|i|is|it|the|can|hola|y|es|me)(?!\p{L}))\p{Lu}\p{Ll}+/u
const SIZE_WORD_BEFORE = /(?<!\p{L})(?:taglia|size|größe|groesse|grösse|taille|talla|misura|la|una|eine|die|une|un|the|in|en|a|lieber|meglio|better|rather|plutôt|mejor)\s+$/iu
const CLOSING = words('grazie|saluti|thanks|thank you|regards|danke|grüßen|grüße|gruß|merci|cordialement|gracias|saludos|saludo')
const UNIT = /^\s*(?:cm|mm|m|kg|kilo|kili|kilos|g|€|eur|euro|%|h|ore|stunden|heures|horas|hours|anni|jahre|ans|años|years|metri|meter|mètres|metros|x)(?![\p{L}])/iu

interface Mention { size: string; negated: boolean; ordered: boolean; question: boolean; from: number; to: number }

/** Is there such a word between the last new thought (or the size named before) and this place? */
function saidBefore(list: RegExp, text: string, at: number, start: number): boolean {
  const before = text.slice(Math.max(start, at - 120), at)
  let from = 0
  for (const part of before.matchAll(BREAK)) from = part.index + part[0].length
  return list.test(before.slice(from).replace(IF_NOT, ' '))
}

function mentionsOf(text: string, sizes: readonly string[]): Mention[] {
  const names = new Map(sizes.map((size) => [key(size), size]))
  const out: Mention[] = []
  // Sentence by sentence: "La L è disponibile?" asks, "Meglio la L." says.
  for (const part of text.matchAll(/[^.!?\n]+(?:[.,](?=\d)[^.!?\n]*)*[.!?]*/g)) {
    const sentence = part[0]
    const question = /\?\s*$/.test(sentence)
    let last = 0
    for (const match of sentence.matchAll(/(?<![\p{L}\d.,])(?:\d{1,3}(?:[.,]5)?(?:\s?X[SL])?|\p{L}[\p{L}\d]*)(?![\p{L}\d])/giu)) {
      const raw = match[0]
      const at = match.index
      // Only the near words decide; a hostile text of 100,000 "M"s must not cost seconds.
      const before = sentence.slice(Math.max(0, at - 120), at)
      const from = part.index + at
      // The words behind it, also over the end of the sentence: "L. Rossi" is one name.
      const after = text.slice(from + raw.length, from + raw.length + 40)
      // "Too small" names no size S.
      if (LONG[raw.toLowerCase()] && /(?<!\p{L})(?:too|so|very|bit)\s+$/iu.test(before)) continue
      const size = names.get(key(raw)) ?? names.get(key(raw.replace(',', '.'))) ?? names.get(key(LONG[raw.toLowerCase()] ?? ''))
      if (!size) continue
      if (/^\d/.test(raw) && !/x/i.test(raw)) {
        if (UNIT.test(after) || /^[.,:/-]\d/.test(after) || /^\s?\d/.test(after) || /[\d][.,:/-]?\s?$/.test(before) || NO_SIZE_AFTER.test(after)) continue
        if (NO_SIZE_BEFORE.test(before) && !SIZE_WORD_BEFORE.test(before)) continue
      } else if (raw.length === 1) {
        if (/^['’]/.test(after) || /\d\s*$/.test(before)) continue
        const asked = SIZE_WORD_BEFORE.test(before)
        if (!asked && INITIAL_AFTER.test(after)) continue
        // "Sì, grazie. S.": a letter alone under a thank you is a signature.
        if (/^\s*$/.test(before) && /^[.\s]*$/.test(after) && CLOSING.test(text.slice(Math.max(0, from - 60), from))) continue
        // A small letter is a size only after a word that asks for one ("la l", "size m", "taglia s").
        if (raw === raw.toLowerCase() && text.trim() !== raw && !/(?<!\p{L})(?:taglia|size|größe|groesse|taille|talla|misura|la|una|eine|die|une|un|the|in|en|a)\s+$/iu.test(before)) continue
      }
      // "Please do not change to L", "la L non la voglio", "è sbagliata la L": the L is no wish. "L, nicht M" is one.
      const behind = after.split(BREAK_ONE)[0].replace(IF, '')
      const refused = saidBefore(NEGATION, sentence, at, last) || saidBefore(WRONG, sentence, at, last) || WRONG.test(behind) || (NEGATION.test(behind) && !sizes.some((other) => other !== size && new RegExp(`(?<![\\p{L}\\d])${other.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu').test(behind)))
      out.push({ size, negated: NOT.test(before) || refused, ordered: ORDERED.test(before), question, from, to: from + raw.length })
      last = at + raw.length
    }
  }
  return out
}

/** Every word is one of a plain yes, the ordered size, or a greeting. One unknown word, and a person reads it. */
function plainYes(text: string, orderedMentions: readonly Mention[]): boolean {
  if (text.includes('?') || ASKS_FOR_IT.test(text)) return false
  let rest = text
  for (const m of [...orderedMentions].sort((a, b) => b.from - a.from)) rest = `${rest.slice(0, m.from)} ${rest.slice(m.to)}`
  const thumb = /[👍👌✅]/u.test(rest)
  // "Cordiali saluti" and a name alone on the last line.
  if (CLOSING.test(rest)) rest = rest.replace(/\n\s*(?:\p{Lu}[\p{L}'’.-]+[^\S\n]*){1,3}\s*$/u, '')
  // "c'est", "l'ordine", "that's": the short word before or behind the ' says nothing by itself.
  rest = rest.toLowerCase().replace(KIND_PICTURES, ' ').replace(/[’']/g, "'").replace(/(?<![\p{L}\d])(?:c|l|d|j|qu|s)'(?=\p{L})/gu, ' ').replace(/'(?:s|è)(?!\p{L})/gu, ' ').replace(/(?<!\p{L})i confirm(?!\p{L})/gu, 'yes').replace(/(?<!\p{L})ma (?=taille|commande)/gu, ' ')
  if (/[^\p{L}\d\s.,;:!()"'…–-]/u.test(rest)) return false
  const said = rest.match(/[\p{L}\d]+/gu) ?? []
  if (!said.every((word) => YES.has(word) || BESIDE.has(word))) return false
  return thumb || orderedMentions.length > 0 || said.some((word) => YES.has(word))
}

/** "The size is right but the colour is wrong": a yes and a "wrong" in one answer. A yes behind a "not" is none. */
function saysYesToo(text: string): boolean {
  for (const word of text.matchAll(/[\p{L}]+/gu)) if (YES.has(word[0].toLowerCase()) && !saidBefore(NEGATION, text, word.index, 0)) return true
  return false
}

/** What the answer says. See the file's head. */
export function readSizeAnswer(input: SizeAnswerInput): SizeAnswer {
  const answer = (kind: SizeAnswerKind, size?: string): SizeAnswer => ({ kind, ...(size ? { size } : {}), by: 'RULE' })
  const text = input.text.trim()
  const ordered = new Set((typeof input.ordered === 'string' ? [input.ordered] : input.ordered).map(key))
  // Nobody hides a size in a letter of two pages; and a hostile text must cost no time.
  if (!text || text.length > 2_000) return answer('UNCLEAR')
  if (CANCEL.test(text)) return answer('UNCLEAR')
  const mentions = mentionsOf(text, input.sizes).filter((m) => !m.ordered)
  const isOrdered = (m: Mention) => ordered.has(key(m.size)) && ordered.size === 1
  const wanted = mentions.filter((m) => !m.negated && !isOrdered(m))
  const said = [...new Set(wanted.filter((m) => !m.question).map((m) => m.size))]
  const asked = [...new Set(wanted.map((m) => m.size))]
  const orderedFine = mentions.some((m) => isOrdered(m) && !m.negated && !m.question)
  const asks = /\?/.test(text)

  if (SOMETIMES.test(text) && (asked.length > 0 || orderedFine)) return answer(asks ? 'QUESTION' : 'UNCLEAR')
  if (said.length === 1) return orderedFine ? answer('UNCLEAR') : answer('OTHER', said[0])
  if (said.length > 1) return answer('UNCLEAR')
  if (asked.length > 0) return answer('QUESTION', asked.length === 1 ? asked[0] : undefined)
  // "Bigger", "too small", "wrong": they want another size, when no "not" stands before it and nothing else is praised.
  const other = [BIGGER, WRONG].map((list) => list.exec(text)).find((hit) => hit && !saidBefore(NEGATION, text, hit.index, 0))
  if (other) return answer(asks ? 'QUESTION' : saysYesToo(text) || mentions.some((m) => m.negated && !isOrdered(m)) ? 'UNCLEAR' : 'OTHER')
  if (asks) return answer('QUESTION')
  return answer(plainYes(text, mentions.filter((m) => isOrdered(m) && !m.negated)) ? 'RIGHT' : 'UNCLEAR')
}
