import { isIP } from 'node:net'

/**
 * Which proxies the API trusts to set `X-Forwarded-For`, read from `NEXUS_TRUST_PROXY`.
 *
 * Unset (or empty) = `1`, exactly today's behaviour: one hop, Railway's edge proxy. `1` (not `true`) so a client
 * cannot spoof `X-Forwarded-For` to dodge the per-IP login throttle.
 *
 * Self-hosted behind cloudflared (and, for browser calls, the web app's proxy) the hop count is not fixed, so the
 * home setting is a LIST of trusted addresses instead: `loopback,linklocal,uniquelocal`. Fastify (proxy-addr) then
 * walks `X-Forwarded-For` from the right and stops at the first address that is not a trusted one — the client
 * Cloudflare saw — whatever the client put on the left.
 *
 * Accepted forms: a whole number of hops (`0`, `1`, `2` …), or a comma-separated list of proxy-addr names
 * (`loopback`, `linklocal`, `uniquelocal`) and IP addresses / CIDR ranges. Anything else, `true` included
 * (trust every hop = spoofable), stops the API at boot rather than guessing.
 */
export const TRUST_PROXY_ENV = 'NEXUS_TRUST_PROXY'
export const DEFAULT_TRUST_PROXY = 1

const NAMED_RANGES = new Set(['loopback', 'linklocal', 'uniquelocal'])

function isAddressOrRange(entry: string): boolean {
  const [address, bits, ...rest] = entry.split('/')
  if (rest.length) return false
  const family = isIP(address)
  if (!family) return false
  if (bits === undefined) return true
  if (!/^\d+$/.test(bits)) return false
  return Number(bits) <= (family === 4 ? 32 : 128)
}

export function resolveTrustProxy(raw: string | undefined): number | string[] {
  const value = raw?.trim()
  if (!value) return DEFAULT_TRUST_PROXY
  if (/^\d+$/.test(value)) return Number(value)
  const entries = value.split(',').map(entry => entry.trim()).filter(Boolean)
  const bad = entries.filter(entry => !NAMED_RANGES.has(entry) && !isAddressOrRange(entry))
  if (!entries.length || bad.length) {
    throw new Error(
      `${TRUST_PROXY_ENV}="${value}" is not a hop count or a list of loopback / linklocal / uniquelocal / IP / CIDR ` +
      `entries${bad.length ? ` (not understood: ${bad.join(', ')})` : ''}. Unset it for the default (${DEFAULT_TRUST_PROXY}).`,
    )
  }
  return entries
}
