import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import http from 'node:http'
import https from 'node:https'

/**
 * The one way to fetch an address a person typed (a catalog source link, a photo link). Moved here from
 * services/pim/catalog-source-fetch.ts so every such fetch shares it (MCP full control P2).
 *
 * - Only http(s), no embedded credentials, only the default ports (80/443).
 * - The host must RESOLVE to public internet addresses only: loopback, private networks, link-local (the cloud
 *   metadata address 169.254.169.254), carrier-grade NAT, test, multicast and non-global IPv6 are refused.
 * - The connection is pinned to the checked DNS answer, so a second lookup cannot swap in another address.
 * - Time and bytes are bounded. Redirects are refused unless `maxRedirects` allows them; each hop is then checked
 *   exactly like the first address before anything is requested from it.
 */

export function publicAddress(address: string): boolean {
  if (isIP(address) === 6) {
    const a = address.toLowerCase()
    // Restrict IPv6 to global unicast, excluding mapped/transition/local ranges.
    return /^[23]/.test(a) && !a.startsWith('2001:') && !a.startsWith('2002:')
  }
  if (isIP(address) !== 4) return false
  const [a, b] = address.split('.').map(Number)
  return a !== 0 && a !== 10 && a !== 127 && a < 224 && !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && [0, 168].includes(b)) && !(a === 100 && b >= 64 && b <= 127) && !(a === 198 && [18, 19, 51].includes(b)) && !(a === 203 && b === 0)
}

/** Why a fetch did not return a body: the address was refused, the source answered non-200, or it was too large. */
export class SafeFetchError extends Error {
  constructor(message: string, readonly reason: 'refused' | 'status' | 'too_large', readonly status?: number) {
    super(message)
    this.name = 'SafeFetchError'
  }
}

export interface SafeFetchOptions {
  maxBytes: number
  timeoutMs: number
  /** How many redirects to follow; 0 (the default) refuses every redirect. */
  maxRedirects?: number
  /** Only https: the first address and every redirect hop (a photo from a link, MCP full control L11). */
  httpsOnly?: boolean
}

export interface SafeFetchResult {
  buffer: Buffer
  contentType: string | null
  /** The address the body came from, after any redirects. */
  url: URL
}

type Answer = { address: string; family: number }

async function checkedAddress(url: URL): Promise<Answer> {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port && !['80', '443'].includes(url.port)) {
    throw new SafeFetchError('Use a public HTTP(S) source URL without embedded credentials or a custom port', 'refused')
  }
  const answers = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true })
  if (!answers.length || answers.some(a => !publicAddress(a.address))) {
    throw new SafeFetchError('Source URL must resolve to a public internet address', 'refused')
  }
  return answers[0]
}

type Hop = { kind: 'body'; buffer: Buffer; contentType: string | null } | { kind: 'redirect'; location: string }

function getPinned(url: URL, address: Answer, options: SafeFetchOptions, followRedirect: boolean): Promise<Hop> {
  const megabytes = Math.round(options.maxBytes / (1024 * 1024))
  return new Promise<Hop>((resolve, reject) => {
    const chunks: Buffer[] = []
    let bytes = 0
    const request = (url.protocol === 'https:' ? https : http).get(url, {
      lookup: ((_hostname, lookupOptions, callback) => lookupOptions.all ? callback(null, [address]) : callback(null, address.address, address.family)) as never,
      signal: AbortSignal.timeout(options.timeoutMs), headers: { 'Accept-Encoding': 'identity' },
    }, response => {
      const status = response.statusCode ?? 0
      const location = response.headers.location
      if (followRedirect && status >= 300 && status < 400 && location) { response.resume(); resolve({ kind: 'redirect', location }); return }
      if (status !== 200) {
        response.resume()
        reject(new SafeFetchError(`Source returned HTTP ${status}${options.maxRedirects ? '' : '; redirects are not followed'}`, 'status', status))
        return
      }
      if (Number(response.headers['content-length']) > options.maxBytes) { request.destroy(new SafeFetchError(`Source exceeds ${megabytes} MB`, 'too_large')); return }
      response.on('data', (chunk: Buffer) => {
        bytes += chunk.length
        if (bytes > options.maxBytes) request.destroy(new SafeFetchError(`Source exceeds ${megabytes} MB`, 'too_large'))
        else chunks.push(chunk)
      })
      response.on('error', reject)
      response.on('end', () => {
        const type = response.headers['content-type']
        resolve({ kind: 'body', buffer: Buffer.concat(chunks), contentType: typeof type === 'string' ? type : null })
      })
    })
    request.on('error', reject)
  })
}

export async function safeFetch(sourceUrl: string, options: SafeFetchOptions): Promise<SafeFetchResult> {
  let url = new URL(sourceUrl)
  const maxRedirects = options.maxRedirects ?? 0
  for (let hop = 0; ; hop++) {
    if (options.httpsOnly && url.protocol !== 'https:') throw new SafeFetchError('Only https:// addresses are fetched', 'refused')
    const address = await checkedAddress(url)
    const result = await getPinned(url, address, options, hop < maxRedirects)
    if (result.kind === 'body') return { buffer: result.buffer, contentType: result.contentType, url }
    url = new URL(result.location, url)
  }
}

/**
 * Check, without fetching, that an address a person typed may be used: the same rules as `safeFetch` (http(s), no
 * credentials, default ports, every DNS answer a public internet address). Throws `SafeFetchError` ('refused').
 */
export async function assertPublicUrl(address: string): Promise<void> {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    throw new SafeFetchError('Use a full http(s) address', 'refused')
  }
  await checkedAddress(url)
}

export interface SafePostOptions {
  timeoutMs: number
  headers: Record<string, string>
  /** Only https (a scheduled export's webhook). */
  httpsOnly?: boolean
}

/**
 * POST bytes to an address a person typed (a scheduled export's webhook, EXP-2). The same checks as `safeFetch`; the
 * connection is pinned to the checked DNS answer; redirects are never followed (a 3xx is the answer); the response
 * body is drained and dropped. Resolves with the HTTP status; throws `SafeFetchError` when the address is refused.
 */
export async function safePost(address: string, body: Uint8Array, options: SafePostOptions): Promise<{ status: number }> {
  const url = new URL(address)
  if (options.httpsOnly && url.protocol !== 'https:') throw new SafeFetchError('Only https:// addresses are used', 'refused')
  const answer = await checkedAddress(url)
  return new Promise<{ status: number }>((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).request(url, {
      method: 'POST',
      lookup: ((_hostname, lookupOptions, callback) => lookupOptions.all ? callback(null, [answer]) : callback(null, answer.address, answer.family)) as never,
      signal: AbortSignal.timeout(options.timeoutMs),
      headers: { ...options.headers, 'Content-Length': String(body.byteLength) },
    }, response => {
      response.on('error', reject)
      response.on('end', () => resolve({ status: response.statusCode ?? 0 }))
      response.resume()
    })
    request.on('error', reject)
    request.end(body)
  })
}
