/**
 * PR-14 (video OFF-08, fix 1): a stored file's SIGNED address, read from the address itself. The API signs a picture's or a preview's
 * address for 60 seconds (factory-api platform/files/rules.ts DOWNLOAD_URL_SECONDS, factory-domain files/preview/rules.ts
 * PREVIEW_URL_SECONDS) in one of two forms:
 *
 *   the local store   `/local-files?token=<payload>.<signature>` (own server, local and test runs; the web draws it as
 *                     `/api/local-files?token=…`): the payload is the grant in base64url JSON — method `m`, storage key `k`,
 *                     expiry `x` (epoch ms), type `t`, disposition `d` (adapters/local-files/local.ts).
 *   R2 (S3 presigned) an absolute https address with `X-Amz-Date`, `X-Amz-Expires` and `X-Amz-Signature` in its query.
 *
 * Pure: no clock of its own, no network. Anything else (a `blob:` or `data:` address, a page of this app) is not a store address.
 */

export interface StoreAddress {
  /** The same bytes asked the same way (the key, the type, the disposition): every new signature of one file has the same identity. */
  readonly identity: string
  /** The signature itself: two addresses with the same signature are the same address. */
  readonly signature: string
  /** The moment the store stops answering it, epoch ms (the API's clock). */
  readonly expiresAt: number
}

/** An address is taken as dead this long before its end (the request of the picture takes a moment too). */
export const DEAD_MARGIN_MS = 5_000

const LOCAL_MARK = 'local-files?token='
const S3_MARK = 'X-Amz-Signature='

/** A quick look before any parsing: could this text be a signed store address? */
export const looksSigned = (text: string): boolean => text.includes(LOCAL_MARK) || text.includes(S3_MARK)

function base64UrlJson(text: string): unknown {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4)
  const binary = atob(padded)
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0))))
}

function localAddressOf(url: string): StoreAddress | null {
  const at = url.indexOf(LOCAL_MARK)
  if (at < 0) return null
  const token = url.slice(at + LOCAL_MARK.length).split(/[&#]/)[0] ?? ''
  const [payload, signature, extra] = token.split('.')
  if (!payload || !signature || extra !== undefined) return null
  try {
    const grant = base64UrlJson(payload) as { m?: unknown; k?: unknown; x?: unknown; t?: unknown; d?: unknown }
    if (grant.m !== 'GET' || typeof grant.k !== 'string' || typeof grant.x !== 'number') return null
    return { identity: `local|${grant.k}|${String(grant.t ?? '')}|${String(grant.d ?? '')}`, signature: token, expiresAt: grant.x }
  } catch {
    return null
  }
}

/** `20261220T222045Z` → epoch ms. */
function amzDate(text: string): number | null {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(text)
  if (!match) return null
  const [, year, month, day, hour, minute, second] = match.map(Number) as [number, number, number, number, number, number, number]
  return Date.UTC(year, month - 1, day, hour, minute, second)
}

function s3AddressOf(url: string): StoreAddress | null {
  if (!/^https?:\/\//i.test(url) || !url.includes(S3_MARK)) return null
  try {
    const parsed = new URL(url)
    const query = parsed.searchParams
    const signature = query.get('X-Amz-Signature')
    const signedAt = amzDate(query.get('X-Amz-Date') ?? '')
    const life = Number(query.get('X-Amz-Expires'))
    if (!signature || signedAt === null || !Number.isFinite(life)) return null
    const asked = `${query.get('response-content-type') ?? ''}|${query.get('response-content-disposition') ?? ''}`
    return { identity: `s3|${parsed.origin}${parsed.pathname}|${asked}`, signature, expiresAt: signedAt + life * 1000 }
  } catch {
    return null
  }
}

/** What a signed store address names, or null for any other address. */
export function storeAddressOf(url: string | null | undefined): StoreAddress | null {
  if (!url || !looksSigned(url)) return null
  return localAddressOf(url) ?? s3AddressOf(url)
}

/** A PDF's address (the type it was signed for): no browser draws it in an `<img>`. */
export const isPdfAddress = (url: string | null | undefined): boolean => /\|application\/pdf\b/i.test(storeAddressOf(url)?.identity ?? '')

/** A store address that is over (or about to be): drawing it would only earn a 403. Any other address is never dead. */
export function isDead(url: string | null | undefined, now: number): boolean {
  const address = storeAddressOf(url)
  return address !== null && address.expiresAt - DEAD_MARGIN_MS <= now
}

/** Every signed store address in a JSON answer (strings at any depth), in the order met. */
export function addressesIn(answer: unknown): string[] {
  const found: string[] = []
  const stack: unknown[] = [answer]
  while (stack.length > 0) {
    const value = stack.pop()
    if (typeof value === 'string') {
      if (looksSigned(value)) found.push(value)
    } else if (Array.isArray(value)) {
      for (let at = value.length - 1; at >= 0; at -= 1) stack.push(value[at])
    } else if (value !== null && typeof value === 'object') {
      const entries = Object.values(value as Record<string, unknown>)
      for (let at = entries.length - 1; at >= 0; at -= 1) stack.push(entries[at])
    }
  }
  return found
}
