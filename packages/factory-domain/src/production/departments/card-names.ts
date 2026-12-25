/**
 * What stands under the short name of a department on a basket card: ONE more language, and only one that the floor which sews it reads (Site.floorLocales).
 * Urdu where it is on; else Italian, where it is on and says more than the short name. The short name itself is the factory's own word.
 * One rule for the paper and for its sample in the window of the print.
 */
export function secondNameOf(department: { readonly shortName: string; readonly nameI18n: unknown }, floorLanguages: readonly string[]): { readonly nameUr: string | null; readonly nameIt: string | null } {
  const names = department.nameI18n !== null && typeof department.nameI18n === 'object' ? (department.nameI18n as Record<string, unknown>) : {}
  const nameIn = (language: string): string | null => {
    const name = floorLanguages.includes(language) ? names[language] : null
    return typeof name === 'string' && name.trim() !== '' && name.trim().toLowerCase() !== department.shortName.trim().toLowerCase() ? name.trim() : null
  }
  const nameUr = nameIn('ur')
  return { nameUr, nameIt: nameUr === null ? nameIn('it') : null }
}
