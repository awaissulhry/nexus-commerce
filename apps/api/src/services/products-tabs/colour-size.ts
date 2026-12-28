/**
 * What colour and what size a product is, and the name that is left without them. The stored values always win
 * (`categoryAttributes.variations`); only a product that holds none is read from its name, then its SKU.
 * Pure. Used by Products › Families, Not finished and AI texts, and by Listings › Not listed yet.
 */
import { garmentSizeRank } from '@nexus/shared/garment-size-order'
import { axisValueSynonymKey } from '../ebay-theme-axes.js'
import { colourOfVariant } from '../messages/size-stock.js'
import { sizeOfVariant } from '../reviews/review-fit.js'

/** Colour words of the names (Italian, English, German, French, Spanish). A word that is not here is never guessed. */
const COLOUR_WORDS = new Set(('nero nera black schwarz noir negro blu blue blau bleu azul navy verde green grün gruen vert rosso rossa red rot rouge rojo ' +
  'giallo gialla yellow gelb jaune amarillo bianco bianca white weiß weiss blanc blanco arancione orange naranja rosa pink grigio grigia grey gray grau gris ' +
  'marrone brown braun marron marrón viola purple lila argento silver silber oro gold beige sand sabbia crema cream fluo antracite anthracite multicolor multicolore').split(' '))
const isColour = (word: string) => COLOUR_WORDS.has(word.toLowerCase())
/** A size that stands in a name: S, 3XL, 48. A number needs two or three digits, or "Kit 2" would be a size. */
const isSize = (word: string) => garmentSizeRank(word) !== null && (!/^\d/.test(word) || /^\d{2,3}([.,]5)?$/.test(word) || /^\d{1,2}XL$/i.test(word))

export interface ColourSize { colour: string | null; size: string | null; /** The name without colour and size. */ root: string; /** Read from the name, not stored in the product. */ guessed: boolean }

/** Without what a taken size leaves behind ("Giacca (Nero, "). A bracket that closes one of the name stays: "Giacca (copy)". */
const tidy = (text: string): string => {
  const cut = text.replace(/\s+/g, ' ').replace(/(?:[\s,;:|/(–—-]|\(\s*\))+$/u, '').trim()
  return cut.endsWith(')') && cut.split(')').length > cut.split('(').length ? tidy(cut.slice(0, -1)) : cut
}

/** Takes the last words off a name while they are a size or a colour, in any order: "Giacca Storm Nero M" → "Giacca Storm". */
function readName(name: string): { root: string; colour: string | null; size: string | null } {
  let rest = name.trim(), size: string | null = null, colour: string | null = null
  // "Name (Nero, M)" and "Name – Nero, M": the list at the end is read as single words.
  const list = /^(.+?)\s*[([]([^)\]]+)[)\]]\s*$/.exec(rest) ?? /^(.+?)\s+[–—|-]\s+([^–—|]+)$/.exec(rest)
  if (list) {
    const parts = list[2].split(/[,/·|]/).map((p) => p.trim().replace(/^(taglia|size|größe|colore|colour|color)\s*:?\s*/i, '')).filter(Boolean)
    if (parts.length <= 3 && parts.length > 0 && parts.every((p) => isSize(p) || p.split(/\s+/).some(isColour))) {
      for (const p of parts) { if (isSize(p)) size ??= p; else colour ??= p }
      return { root: tidy(list[1]), colour, size }
    }
  }
  for (let i = 0; i < 6; i++) {
    const m = /^(.+?)[\s,;/|–—-]+([^\s,;/|()]+)$/u.exec(rest)
    if (!m) break
    const word = m[2]
    if (!size && isSize(word)) size = word
    else if (isColour(word) && (!colour || i < 4)) colour = colour ? `${word} ${colour}` : word
    else if (/^(taglia|size|größe|tg\.?|colore|colour|color)$/i.test(word) && (size || colour)) { /* the label of what was just read */ } else break
    rest = m[1]
  }
  return { root: tidy(rest), colour, size }
}

const strip = (root: string, value: string | null) => {
  if (!value) return root
  const at = root.toLowerCase().lastIndexOf(value.toLowerCase())
  if (at <= 0 || at + value.length < root.length - 1) return root
  return tidy(root.slice(0, at))
}

export function colourSizeOf(product: { name: string; sku: string; variantAttributes?: unknown; categoryAttributes?: unknown }): ColourSize {
  const stored = { colour: colourOfVariant(product), size: sizeOfVariant(product) }
  const read = readName(product.name)
  const last = product.sku.split(/[-_ ]/).pop() ?? ''
  const size = stored.size ?? read.size ?? (product.sku.includes('-') && isSize(last) ? last.toUpperCase() : null)
  const colour = stored.colour ?? read.colour
  // A stored colour of two words ("Nero opaco") leaves the name too.
  return { colour, size, root: strip(strip(read.root, stored.size), stored.colour) || product.name.trim(), guessed: (!stored.colour && !!colour) || (!stored.size && !!size) }
}

/** Two names that say the same: small letters, no marks, one space. */
export const nameKey = (name: string) => name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** Nero = Black. */
export const colourKey = (colour: string | null) => (colour ? axisValueSynonymKey(colour) : '')
/** How much of two names is the same, 0 to 1: the words both have, of the words of the shorter one. */
export function sameWords(a: string, b: string): number {
  const words = (t: string) => new Set(nameKey(t).split(' ').filter((w) => w.length > 1))
  const [x, y] = [words(a), words(b)]
  if (!x.size || !y.size) return 0
  return [...x].filter((w) => y.has(w)).length / Math.min(x.size, y.size)
}
