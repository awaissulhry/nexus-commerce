import { addressesIn, isDead, storeAddressOf } from './address'

/**
 * PR-14 (video OFF-08, fix 1) — the ONE place a picture finds a fresh address when the one it holds has expired. The API signs a
 * file's address for 60 seconds, and a page keeps the read that named it much longer: a tab opened, a part scrolled into view or
 * drawn again after that minute asked the store with a dead address (403) and drew a broken picture (OFF-08: the Production tab's
 * "What we make it to", 68 s after the order was read).
 *
 * The browser's API client (lib/api/browser.ts → client.ts `rememberAddresses`) gives every GET answer that holds signed addresses
 * to `rememberRead`, with the way to ask that same GET again. A picture (StoreImage.tsx) whose address is dead asks
 * `freshAddress`: the newest address of the same file this tab already holds, else that GET asked again — ONE request for every
 * picture of that answer (they wait for the same one) — and the same file's address in its answer. Nothing is signed again on the
 * web, nothing is kept longer than the API allows, and the API decides again who may see the file (the read is the person's own).
 *
 * Never a loop: a read that answered less than REREAD_GAP_MS ago is not asked again for a picture that only LOOKS dead (a clock
 * set wrong), and a picture that FAILED makes its read be asked again at most once a minute per file. Browser only: the server's
 * client never feeds it (a module of the server is shared by every person). Bounded: the newest KEEP files and reads.
 */

/** A read that answered this recently is not asked again for an address that only looks dead by this browser's clock. */
export const REREAD_GAP_MS = 15_000
/** A file whose picture failed asks its read again at most this often (a deleted file never loops). */
export const FAILED_GAP_MS = 60_000
const KEEP = 2_000

interface Read {
  again: () => Promise<unknown>
  answeredAt: number
  out: Promise<void> | null
}

interface Known {
  /** The address as this browser asks it. */
  readonly url: string
  readonly read: Read
}

const reads = new Map<string, Read>()
const latest = new Map<string, Known>()
const failedAt = new Map<string, number>()

/** Insert as the newest; the oldest goes when the map is full. */
function keep<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key)
  map.set(key, value)
  if (map.size > KEEP) map.delete(map.keys().next().value as string)
}

/** A path of the API as this browser asks it (`/local-files?…` → `/api/local-files?…`); an absolute address as it is. */
const placed = (url: string, base: string): string => (url.startsWith('/') && !url.startsWith('//') ? `${base.replace(/\/+$/, '')}${url}` : url)

/**
 * A GET answered: its signed addresses are the newest of their files, and `again` asks the same GET once more. `key` names the read
 * (the client's company and link, the path and query): the same read asked again replaces its entry. An answer with no signed
 * address is not kept.
 */
export function rememberRead(key: string, answer: unknown, again: () => Promise<unknown>, base: string, now = Date.now()): void {
  const urls = addressesIn(answer)
  if (urls.length === 0) return
  let read = reads.get(key)
  if (read) {
    read.again = again
    read.answeredAt = now
  } else read = { again, answeredAt: now, out: null }
  keep(reads, key, read)
  for (const url of urls) {
    const address = storeAddressOf(url)
    if (address) keep(latest, address.identity, { url: placed(url, base), read })
  }
}

/**
 * Ask the read again; every picture of it waits for the same request. Answered or failed, the read counts as answered now (no
 * storm): an answer that no longer names any signed address is not remembered (rememberRead), so it would not set the moment itself
 * (PR-19: each new picture of that file asked the GET again).
 */
function askAgain(read: Read): Promise<void> {
  if (!read.out) {
    const answered = (): void => {
      read.answeredAt = Date.now()
    }
    read.out = read
      .again()
      .then(answered, answered)
      .finally(() => {
        read.out = null
      })
  }
  return read.out
}

const sameAddress = (a: string, b: string): boolean => storeAddressOf(a)?.signature === storeAddressOf(b)?.signature

/**
 * A fresh address of the file `url` names, or null (not a store address, no read of this tab named it, the read no longer names it,
 * or it was asked too recently). `failed`: the picture's request failed (else the address only looked dead before it was drawn).
 */
export async function freshAddress(url: string, failed: boolean, now = Date.now()): Promise<string | null> {
  const address = storeAddressOf(url)
  if (!address) return null
  const known = latest.get(address.identity)
  if (!known) return null
  const newer = sameAddress(known.url, url) ? null : known.url
  if (newer && !isDead(newer, now)) return newer
  if (failed) {
    if ((failedAt.get(address.identity) ?? -Infinity) > now - FAILED_GAP_MS) return newer
    keep(failedAt, address.identity, now)
  } else if (!known.read.out && now - known.read.answeredAt < REREAD_GAP_MS) return newer
  await askAgain(known.read)
  const after = latest.get(address.identity)
  return after && !sameAddress(after.url, url) ? after.url : null
}

/** Forget everything (tests; a sign-out reloads the page). */
export function resetStoreAddresses(): void {
  reads.clear()
  latest.clear()
  failedAt.clear()
}
