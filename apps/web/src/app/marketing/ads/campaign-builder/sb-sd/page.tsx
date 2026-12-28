/** Sponsored Brands and Sponsored Display have a maker each now: the old address says with `type` which one (none: Display, as before). */
import { movedTo, type OldQuery } from '../../_shared/movedTo'

export const dynamic = 'force-dynamic'

export default async function Page({ searchParams }: { searchParams: OldQuery }) {
  const { type, ...rest } = await searchParams
  return movedTo(`/marketing/ads/create/${String(type).toUpperCase() === 'SB' ? 'sponsored-brands' : 'sponsored-display'}`, Promise.resolve(rest))
}
