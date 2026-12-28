/**
 * SKU window › Supplier › Clear: the SKU has no preferred supplier any more. It is the reorder settings' own save (`PUT …/replenishment/
 * rules/:productId`, with the time the settings were read: 409 when somebody saved them meanwhile, one audit row).
 */
import { getBackendUrl } from '@/lib/backend-url'
import { answerWords } from '../../_lib/readErrorWords'
import { sendJson } from './useWindowRead'

const NOTHING = 'Nothing was changed.'

/** null = done; else why not, in words. A supplier that somebody else picked in the meantime stays. */
export async function clearSupplier(productId: string, supplier: { id: string; name: string }): Promise<string | null> {
  const path = `/api/fulfillment/replenishment/rules/${encodeURIComponent(productId)}`
  let now: { preferredSupplierId?: string | null; updatedAt?: string | null } | null
  try {
    const res = await fetch(`${getBackendUrl()}${path}`, { cache: 'no-store' })
    now = await res.json().catch(() => null)
    if (!res.ok || !now) return `${answerWords(res.status, now)} ${NOTHING}`
  } catch {
    return `Nexus did not answer. ${NOTHING}`
  }
  if (now.preferredSupplierId !== supplier.id) return `${supplier.name} is not the preferred supplier any more: somebody changed it. ${NOTHING}`
  const r = await sendJson('PUT', path, { expectedUpdatedAt: now.updatedAt ?? null, preferredSupplierId: null })
  if (r.status === 409) return `Somebody saved these settings at the same moment. Look at them again. ${NOTHING}`
  if (r.status == null) return 'Nexus did not answer. Open the SKU again to see if it is cleared.'
  return r.status < 300 ? null : `${answerWords(r.status, r.body)} ${NOTHING}`
}
