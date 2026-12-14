import { AmazonFbaScreen } from '../_amazonFba/AmazonFbaScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Stock › Amazon FBA (ISR v2 ST-10, boards S09, S09P, S09s): what Amazon holds for us, read only. Replaces the old FBA Pan-EU tab. */
export default function StockAmazonFbaPage() {
  return <AmazonFbaScreen />
}
