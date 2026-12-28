import RemovalsScreen from './_removals/RemovalsScreen'

export const dynamic = 'force-dynamic'

/**
 * Outbound › Removals: which removal orders Amazon FBA has, their parcels, and what our own warehouse received of them. Read only:
 * a removal is made in Seller Central. The screen lives in `./_removals/` with its pure model (`removalsModel.ts`, tested).
 */
export default function RemovalsPage() {
  return <RemovalsScreen />
}
