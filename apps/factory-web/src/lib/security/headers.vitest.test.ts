import { afterEach, describe, expect, it, vi } from 'vitest'
import { contentSecurityPolicy, HSTS_VALUE, securityHeaderRules } from './headers'

/**
 * owr-b-45 (GOLIVE, the public test tunnel): every answer of this web carries the page security headers, from ONE place
 * (lib/security/headers.ts → next.config.ts `headers()`). Read here as Next reads them: the config's own `headers()` for a
 * production server and for `next dev`.
 */

const configFor = async (phase: string) => (await import('../../../next.config')).default(phase)
const directivesOf = (csp: string): Map<string, string> => new Map(csp.split('; ').map((part) => [part.split(' ')[0]!, part.slice(part.indexOf(' ') + 1)]))

describe('owr-b-45: the page security headers', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('a production page answer: CSP (frame-ancestors none), X-Frame-Options DENY, nosniff, Referrer-Policy — on EVERY path', async () => {
    vi.stubEnv('FACTORY_API_URL', 'http://127.0.0.1:8190')
    const rules = (await (await configFor('phase-production-server')).headers?.()) ?? []
    const everyPath = rules.filter((rule) => rule.source === '/:path*' && !('has' in rule && rule.has))
    const headers = new Map(everyPath.flatMap((rule) => rule.headers).map((header) => [header.key.toLowerCase(), header.value]))
    expect(headers.get('x-frame-options')).toBe('DENY')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin')
    const csp = directivesOf(headers.get('content-security-policy')!)
    expect(csp.get('frame-ancestors')).toBe("'none'")
    expect(csp.get('object-src')).toBe("'none'")
    expect(csp.get('base-uri')).toBe("'self'")
    expect(csp.get('form-action')).toBe("'self'")
    expect(csp.get('default-src')).toBe("'self'")
    expect(csp.get('script-src')).toBe("'self' 'unsafe-inline'")
    expect(csp.get('script-src')).not.toContain('unsafe-eval')
    expect(csp.get('connect-src')).toBe("'self' https://*.r2.cloudflarestorage.com")
    // the floor prints a PDF it made from a hidden frame (blob:) — frame-src must keep blob:
    expect(csp.get('frame-src')).toBe("'self' blob:")
    // No HSTS on the every-path rule: plain http://localhost never gets it.
    expect(headers.has('strict-transport-security')).toBe(false)
  })

  it('HSTS only when the edge says the request came over HTTPS (X-Forwarded-Proto: https)', async () => {
    vi.stubEnv('FACTORY_API_URL', 'http://127.0.0.1:8190')
    const rules = (await (await configFor('phase-production-server')).headers?.()) ?? []
    const hsts = rules.filter((rule) => rule.headers.some((header) => header.key === 'Strict-Transport-Security'))
    expect(hsts).toEqual([{ source: '/:path*', has: [{ type: 'header', key: 'x-forwarded-proto', value: 'https' }], headers: [{ key: 'Strict-Transport-Security', value: HSTS_VALUE }] }])
  })

  it('`next dev` alone adds eval (React refresh) and a socket (hot reload); the rest is the same', () => {
    const dev = directivesOf(contentSecurityPolicy(true))
    const build = directivesOf(contentSecurityPolicy(false))
    expect(dev.get('script-src')).toBe("'self' 'unsafe-inline' 'unsafe-eval'")
    expect(dev.get('connect-src')).toBe("'self' https://*.r2.cloudflarestorage.com ws: wss:")
    for (const [name, value] of build) if (name !== 'script-src' && name !== 'connect-src') expect(dev.get(name), name).toBe(value)
    expect(securityHeaderRules(true)[1]).toEqual(securityHeaderRules(false)[1])
  })
})
