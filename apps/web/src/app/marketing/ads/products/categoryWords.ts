/** The kind of a product comes as Amazon's code ("CAMPING_CHAIR"): "Camping chair". A name that a person wrote stays as it is. */
export function categoryWords(name: string): string {
  if (!/^[A-Z0-9]+(?:_[A-Z0-9]+)*$/.test(name) || name.length < 4) return name
  const words = name.toLowerCase().split('_').join(' ')
  return words[0]!.toUpperCase() + words.slice(1)
}
