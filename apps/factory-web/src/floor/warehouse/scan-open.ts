import type { ApiClient } from '../../lib/api/client'
import { fetchBasket } from '../basket/api'
import type { ScanRead } from '../scan/scan-model'
import { keptHand, scanForMove } from '../tasks/move/api'
import { TASK_ROUTES } from '../tasks/routes'
import { givePath } from './model'

/**
 * What a scan opens for a person at the warehouse, before Scan anything says what a thing is: a basket's card gives that basket its material; a
 * lot, a hide, a roll or a rest is in their hands now, so the next scan is the shelf it goes to. Null: neither; Scan anything answers.
 */
export async function warehouseOpen(api: ApiClient, read: ScanRead, may: { readonly give: boolean; readonly move: boolean }, online = true): Promise<{ readonly page: string; readonly code: string | null } | null> {
  if (read.kind === 'label' && read.type !== 'bundle') return may.move && (['lot', 'hide', 'roll', 'remnant'] as const).some((type) => type === read.type) ? { page: TASK_ROUTES.move, code: read.code } : null
  if (read.kind !== 'label' && read.kind !== 'free') return null
  if (read.kind === 'free' && (read.cutTicket === true || read.trolley === true)) return null
  // With no network only what this phone read before can be moved; the page says so of the rest.
  if (!online) return may.move && keptHand(read.code) ? { page: TASK_ROUTES.move, code: read.code } : null
  if (may.give) {
    const basket = await fetchBasket(api, read.code.trim().toUpperCase(), true)
    const work = basket.ok ? basket.value.basket?.workOrderId : undefined
    if (work) return { page: givePath(work), code: null }
  }
  if (read.kind === 'label' || !may.move) return null
  return (await scanForMove(api, read.code)).ok ? { page: TASK_ROUTES.move, code: read.code } : null
}
