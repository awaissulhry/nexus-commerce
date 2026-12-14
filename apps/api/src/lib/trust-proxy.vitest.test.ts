/**
 * NEXUS_TRUST_PROXY — which hops the API believes about X-Forwarded-For.
 *
 * The arms run a real Fastify instance with `inject` (no network, no database) and read `req.ip`, which is what the
 * per-IP login throttle, the API-key IP allow-list and the login log use.
 */
import { afterAll, describe, expect, it } from 'vitest'
import Fastify, { type FastifyInstance } from 'fastify'
import { DEFAULT_TRUST_PROXY, resolveTrustProxy } from './trust-proxy.js'

const apps: FastifyInstance[] = []
afterAll(async () => { await Promise.all(apps.map(app => app.close())) })

/** The client IP the API would record for a request that reached it from `remoteAddress` with this header. */
async function clientIp(raw: string | undefined, remoteAddress: string, xff?: string): Promise<string> {
  const app = Fastify({ trustProxy: resolveTrustProxy(raw) })
  apps.push(app)
  app.get('/ip', async req => ({ ip: req.ip }))
  const response = await app.inject({ method: 'GET', url: '/ip', remoteAddress, headers: xff ? { 'x-forwarded-for': xff } : {} })
  return response.json().ip
}

const HOME = 'loopback,linklocal,uniquelocal'
const PHONE = '203.0.113.7' // the client Cloudflare saw (documentation range)

describe('resolveTrustProxy — the setting', () => {
  it('unset or empty is exactly today: one hop', () => {
    expect(DEFAULT_TRUST_PROXY).toBe(1)
    expect(resolveTrustProxy(undefined)).toBe(1)
    expect(resolveTrustProxy('')).toBe(1)
    expect(resolveTrustProxy('  ')).toBe(1)
  })

  it('takes a hop count or a list of names, addresses and ranges', () => {
    expect(resolveTrustProxy('2')).toBe(2)
    expect(resolveTrustProxy(HOME)).toEqual(['loopback', 'linklocal', 'uniquelocal'])
    expect(resolveTrustProxy(' loopback , 172.18.0.0/16, ::1 ')).toEqual(['loopback', '172.18.0.0/16', '::1'])
  })

  it('refuses what it does not understand — `true` (every hop, spoofable) included — instead of guessing', () => {
    expect(() => resolveTrustProxy('true')).toThrow('NEXUS_TRUST_PROXY')
    expect(() => resolveTrustProxy('loopback,cloudflare')).toThrow('not understood: cloudflare')
    expect(() => resolveTrustProxy('10.0.0.0/33')).toThrow('not understood')
    expect(() => resolveTrustProxy(',')).toThrow('NEXUS_TRUST_PROXY')
  })
})

describe('req.ip behind each proxy chain', () => {
  it('default (unset) on Railway: one edge hop, the client is the last X-Forwarded-For entry', async () => {
    expect(await clientIp(undefined, '100.64.0.2', PHONE)).toBe(PHONE)
    // A client that forges X-Forwarded-For still gets its real address: only one hop is believed.
    expect(await clientIp(undefined, '100.64.0.2', `1.2.3.4, ${PHONE}`)).toBe(PHONE)
  })

  it('home list, cloudflared straight to the API: cloudflared appends the client; the container sees the Docker gateway', async () => {
    expect(await clientIp(HOME, '172.17.0.1', PHONE)).toBe(PHONE)
    expect(await clientIp(HOME, '127.0.0.1', PHONE)).toBe(PHONE)
  })

  it('home list, cloudflared → web proxy → API: two private hops are walked past, the client is found', async () => {
    expect(await clientIp(HOME, '172.18.0.5', `${PHONE}, 172.18.0.1`)).toBe(PHONE)
    // The same chain with the default `1` would record the Docker gateway for every user — why the setting exists.
    expect(await clientIp(undefined, '172.18.0.5', `${PHONE}, 172.18.0.1`)).toBe('172.18.0.1')
  })

  it('home list: a forged X-Forwarded-For on the left is ignored — the rightmost untrusted address wins', async () => {
    expect(await clientIp(HOME, '172.18.0.5', `1.2.3.4, ${PHONE}, 172.18.0.1`)).toBe(PHONE)
    // A forged PRIVATE address still cannot hide the client: walking stops at the first public one.
    expect(await clientIp(HOME, '172.18.0.5', `10.9.9.9, ${PHONE}, 172.18.0.1`)).toBe(PHONE)
  })

  it('home list: a direct request from a public address is that address, whatever it claims', async () => {
    expect(await clientIp(HOME, '198.51.100.9', '1.2.3.4')).toBe('198.51.100.9')
  })
})
