import { ToastProvider } from '@/design-system/components/Toast'
import { LocationsScreen } from '../_locations/LocationsScreen'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** Stock › Locations (ISR v2 ST-17, boards S12, S12b, S12P): warehouses, Amazon FBA, Shopify locations and bins. */
export default function StockLocationsPage() {
  return (
    <ToastProvider>
      <LocationsScreen />
    </ToastProvider>
  )
}
