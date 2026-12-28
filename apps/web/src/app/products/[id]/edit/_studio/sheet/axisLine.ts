/**
 * The small line under a variation's SKU ("Giallo · S"): its values on the family's variation axes, always in the family's
 * order (2026-12-24). The read lists them in the order it stored them, so the same row read "Giallo · S" on Amazon Italy
 * and "S · Giallo" on eBay Germany; and a product that stores its axes under their Italian names had no line at all.
 */

/** One axis under its names in the languages of the markets (the API's table: `variant-attribute-keys.ts`). */
const SAME_AXIS: Readonly<Record<string, readonly string[]>> = {
  color: ['color', 'colour', 'colore', 'colori', 'colorname', 'colourname', 'farbe', 'couleur', 'kleur'],
  size: ['size', 'sizename', 'taglia', 'misura', 'größe', 'groesse', 'grosse', 'taille', 'talla', 'maat', 'maten'],
  style: ['style', 'stylename', 'stile'],
}
const fold = (name: string) => name.toLowerCase().replace(/[\s_-]/g, '')

/** The same id for "Colore", "color" and "Colour"; any other axis is its own name, folded. */
export function axisId(name: string): string {
  const key = fold(name)
  return Object.keys(SAME_AXIS).find(id => SAME_AXIS[id].includes(key)) ?? key
}

/** The values in the family's order; a value of an axis the family does not name comes last. An axis stored under two of its names ("Color" and "Colore") is said once, with the name the family uses. */
export function axisLine(values: Readonly<Record<string, unknown>> | null | undefined, familyAxes: readonly string[]): Array<{ axis: string; value: string }> {
  const order = familyAxes.map(axisId)
  const rank = (axis: string) => { const at = order.indexOf(axisId(axis)); return at < 0 ? order.length : at }
  return Object.entries(values ?? {}).map(([axis, value], i) => ({ axis, value: String(value ?? '').trim(), i }))
    .filter(entry => entry.value !== '')
    .sort((a, b) => rank(a.axis) - rank(b.axis) || Number(!familyAxes.includes(a.axis)) - Number(!familyAxes.includes(b.axis)) || a.i - b.i)
    .filter((entry, at, all) => all.findIndex(other => axisId(other.axis) === axisId(entry.axis)) === at)
    .map(({ axis, value }) => ({ axis, value }))
}
