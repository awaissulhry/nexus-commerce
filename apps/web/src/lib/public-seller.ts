/** The business a buyer's page belongs to, as the server knows it. Null = not known: the page then names nobody. */
export interface PublicSeller { name: string; email: string }
export const sellerOf = (value: unknown): PublicSeller | null => {
  const seller = value as Partial<PublicSeller> | null | undefined
  return seller && typeof seller.name === 'string' && seller.name.trim() !== '' && typeof seller.email === 'string' && seller.email.includes('@') ? { name: seller.name, email: seller.email } : null
}
