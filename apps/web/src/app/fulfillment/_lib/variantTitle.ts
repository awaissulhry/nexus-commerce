/**
 * A size's name with what makes it differ: "GALE Jacket" + "Black · L" → "GALE Jacket · Black · L". A name that ends with those words
 * already, however they are joined ("Boots Nero 39" + "Nero · 39"), stays as it is. Pure.
 */
const plain = (words: string) => words.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')

export function variantTitle(name: string, variant: string | null | undefined): string {
  const words = variant?.trim()
  if (!words) return name
  return ` ${plain(name)}`.endsWith(` ${plain(words)}`) ? name : `${name} · ${words}`
}
