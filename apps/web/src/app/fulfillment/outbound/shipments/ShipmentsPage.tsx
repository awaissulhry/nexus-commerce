'use client'

/**
 * Outbound › Shipments — the page (plan U6). The screen lives in `_ship/` (boards O18LabelToBuy, O18bStates); a row opens
 * its order in the shell's popup (`?order=`, OrderModalHost).
 */
import ShipmentsScreen from './_ship/ShipmentsScreen'

export default function ShipmentsPage() {
  return <ShipmentsScreen />
}
