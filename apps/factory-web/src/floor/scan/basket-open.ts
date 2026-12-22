import type { ApiClient } from '../../lib/api/client'
import { fetchBasket, fetchPageBaskets, type PageBaskets } from '../basket/api'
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
 * owr-s5-19 step 7 (look row W-5; design walk 5 "B-0405"): a typed basket NAME ("B-0001J2", the name every floor screen shows) is a free
 * code too: the server reads it as that basket's card code (production/baskets/read.ts codeOf), and the page opens at the card code
 * the server answered, so the page, its writes and its address are the card's, as after a scan.
 */
export async function basketOpenFor(api: ApiClient, deviceMode: string | null | undefined, read: ScanRead, stationMode?: FloorMode | null): Promise<BasketOpen | null> {
  const page = basketPageFor(deviceMode, read, stationMode)
  if (page) return { page, code: read.code }
  const code = basketToAsk(deviceMode, read, stationMode)
  if (code === null) return null
  const answer = await fetchBasket(api, code, true)
  if (!answer.ok) return null
  const card = answer.value.basket?.code ?? code
  return { page: basketPath(card), code: card }
}

/**
 * The baskets of a printed design page (its code is the work order's number, which names no basket): asked on the devices of the basket
 * screens for a free code that is no basket's own. Null: not such a device or code, no basket is made from it here, or no answer — the
 * caller goes on as before (Scan anything looks the code up). One basket opens at once; of several the person taps theirs (the scan page).
 */
export async function pageBasketsFor(api: ApiClient, deviceMode: string | null | undefined, read: ScanRead, stationMode?: FloorMode | null): Promise<PageBaskets | null> {
  const code = basketToAsk(deviceMode, read, stationMode)
  if (code === null) return null
  const answer = await fetchPageBaskets(api, code)
  return answer.ok && answer.value.baskets.length > 0 ? answer.value : null
}
