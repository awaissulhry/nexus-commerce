/**
 * Messages — what a buyer's answer to "is this the right size?" says, by plain word rules in Italian, German, French,
 * Spanish and English. It reads the buyer's OWN words, never a translation. Pure.
 *
 *   RIGHT     "Sì, la M va bene" — the ordered size is right.
 *   OTHER     "Meglio la L, grazie" — another size, with its name when it is said ("a bigger one" has none).
 *   QUESTION  "Is the L better for 1.84 m?" — they ask, nothing is decided.
 *   UNCLEAR   anything else. Never a guess: two other sizes, a "maybe", a cancel.
 *
 * It decides nothing by itself: a person always confirms (size card). A single letter counts only as a word of its own:
 * "la L" is a size, "l'ordine" and "1,84 m" are not.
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

const YES = words("s[iì]|sì|ok(?:ay)?|va bene|vanno bene|perfett[oa]|giust[oa]|corrett[oa]|conferm[oa]|esatt[oa]|yes|yep|right|correct|fine|good|perfect|ja|richtig|passt|stimmt|korrekt|genau|oui|bonne?|parfaite?|exacte?|correcte?|convient|sí|correct[oa]|vale|bien|perfect[oa]")
const NOT = /(?<!\p{L})(?:non|not|no|nicht|kein[e]?|pas|invece (?:di|della|del)|al posto (?:di|della|del)|anzich[eé]|instead of|rather than|(?:an)?statt|anstelle|au lieu (?:de|du)|en vez de|en lugar de)(?:\s+(?:il|lo|la|le|the|a|die|der|den|das|einer?|de|du|una?|el|in|en|size|taglia|größe|taille|talla|is|è|es|ist)){0,3}\s*$/iu
const ORDERED = /(?<!\p{L})(?:ordinat[oa]|ordered|bestellt(?:e)?|command[ée]e?|pedid[oa]|pedí|preso|bought|gekauft|acheté|comprad[oa])(?:\s+(?:il|la|the|a|die|der|una?|size|taglia|größe|taille|talla|in|en|le|el)){0,3}\s*$/iu
const SOMETIMES = words('forse|magari|maybe|perhaps|sometimes|usually|normally|vielleicht|manchmal|normal(?:erweise)?|meistens|peut-être|parfois|normalement|d[’\']habitude|quizás?|a veces|normalmente|di solito|a volte|oppure|or|oder|ou|tra|between|zwischen|entre')
const CANCEL = words('annull\\p{L}*|cancel\\p{L}*|stornier\\p{L}*|storno|annuler\\p{L}*')
const BIGGER = words('più (?:grande|piccol[oa]|larg[oa]|strett[oa])|bigger|larger|smaller|size (?:up|down)|größer\\p{L}*|kleiner\\p{L}*|plus (?:grande?|petite?)|más (?:grande|pequeñ[oa])')
const WRONG = words('sbagliat[oa]|wrong|falsch|mauvaise|erron[eé]e?|equivocad[oa]')
const UNIT = /^\s*(?:cm|mm|m|kg|kilo|kili|kilos|g|€|eur|euro|%|h|ore|stunden|heures|horas|hours|anni|jahre|ans|años|years|metri|meter|mètres|metros|x)(?![\p{L}])/iu

interface Mention { size: string; negated: boolean; ordered: boolean; question: boolean }

function mentionsOf(text: string, sizes: readonly string[]): Mention[] {
  const names = new Map(sizes.map((size) => [key(size), size]))
  const out: Mention[] = []
  // Sentence by sentence: "La L è disponibile?" asks, "Meglio la L." says.
  for (const sentence of text.match(/[^.!?\n]+(?:[.,](?=\d)[^.!?\n]*)*[.!?]*/g) ?? []) {
    const question = /\?\s*$/.test(sentence)
    for (const match of sentence.matchAll(/(?<![\p{L}\d.,])(?:\d{1,3}(?:[.,]5)?(?:\s?X[SL])?|\p{L}[\p{L}\d]*)(?![\p{L}\d])/giu)) {
      const raw = match[0]
      const at = match.index
      // Only the near words decide; a hostile text of 100,000 "M"s must not cost seconds.
      const before = sentence.slice(Math.max(0, at - 120), at)
      const after = sentence.slice(at + raw.length, at + raw.length + 40)
      const size = names.get(key(raw)) ?? names.get(key(raw.replace(',', '.'))) ?? names.get(key(LONG[raw.toLowerCase()] ?? ''))
      if (!size) continue
      if (/^\d/.test(raw) && !/x/i.test(raw)) {
        if (UNIT.test(after) || /^[.,:/-]\d/.test(after) || /[\d][.,:/-]$/.test(before)) continue
      } else if (raw.length === 1) {
        if (/^['’]/.test(after) || /\d\s*$/.test(before) || /^\./.test(after) && /^\.\s*\p{Lu}/u.test(after)) continue
        // A small letter is a size only after a word that asks for one ("la l", "size m", "taglia s").
        if (raw === raw.toLowerCase() && !/(?:taglia|size|größe|groesse|taille|talla|misura|la|una|eine|die|une|un|the|in|en|a)\s+$/iu.test(before)) continue
      }
      out.push({ size, negated: NOT.test(before), ordered: ORDERED.test(before), question })
    }
  }
  return out
}

/** What the answer says. See the file's head. */
export function readSizeAnswer(input: SizeAnswerInput): SizeAnswer {
  const answer = (kind: SizeAnswerKind, size?: string): SizeAnswer => ({ kind, ...(size ? { size } : {}), by: 'RULE' })
  const text = input.text.trim()
  const ordered = new Set((typeof input.ordered === 'string' ? [input.ordered] : input.ordered).map(key))
  if (!text) return answer('UNCLEAR')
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
  if (mentions.some((m) => isOrdered(m) && m.negated)) return answer(BIGGER.test(text) || WRONG.test(text) ? 'OTHER' : 'UNCLEAR')
  if (BIGGER.test(text) || WRONG.test(text)) return answer(asks ? 'QUESTION' : 'OTHER')
  if (asks) return answer('QUESTION')
  if ((YES.test(text) || orderedFine) && !/^\s*(?:no|non|nein|not)(?![\p{L}])/iu.test(text)) return answer('RIGHT')
  return answer('UNCLEAR')
}
