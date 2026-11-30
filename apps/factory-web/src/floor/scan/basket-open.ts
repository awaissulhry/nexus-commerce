import type { ApiClient } from '../../lib/api/client'
import { fetchBasket } from '../basket/api'
import { basketPath } from '../basket/model'
import type { FloorMode } from '../model'
import { basketPageFor, basketToAsk } from '../tasks/routes'
import type { ScanRead } from './scan-model'

/** The basket page a code opens, with the code handed to it (the page reads it "as a scan"). */
export interface BasketOpen {
  readonly page: string
  readonly code: string
}

/**
 * owr-s5-12 (look row W-5; design walk 5: Omar, 2 · Cutting → Scan → B-0405 → "This basket is in another department." → Take it here) —
 * ONE reader of a basket's code on the devices of the basket screens, for the camera's read and the typed basket number alike:
 *
 *   a basket's label     its page at once (tasks/routes.ts basketPageFor; no call)
 *   a free code          asked as a basket (tasks/routes.ts basketToAsk → `GET /production/baskets/<code>`, as a scan): a basket the
 *                        server finds opens its page (also one it refuses now — an old ticket: the page says why); not found,
 *                        another customer's (the brand wall answers it as not found), offline or signed out → null
 *   anything else        null
 *
 * Null: the caller goes on as before (Scan anything looks the code up; the home's router tries its tasks).
 */
export async function basketOpenFor(api: ApiClient, deviceMode: string | null | undefined, read: ScanRead, stationMode?: FloorMode | null): Promise<BasketOpen | null> {
  const page = basketPageFor(deviceMode, read, stationMode)
  if (page) return { page, code: read.code }
  const code = basketToAsk(deviceMode, read, stationMode)
  if (code === null) return null
  const answer = await fetchBasket(api, code, true)
  return answer.ok ? { page: basketPath(code), code } : null
}
