import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * owr-b-42 (plan row 16; the Owner's end list 17, his yes 2026-12-02): the file store's two presigns are `signedHere` — a presigned
 * address is a local signature (adapters/r2/r2.ts getSignedUrl), nothing is sent to the store — so they take no token from the
 * store account's rate bucket. Every operation that reaches the store keeps its token. The gateway's own rule (no token for
 * `signedHere`, every other step kept) is proved on PostgreSQL + Redis in gateway/gateway.pg.vitest.test.ts.
 */

const source = (path: string): string => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8')
const operationsOf = (text: string): Map<string, string> => {
  const found = new Map<string, string>()
  for (const match of text.matchAll(/\{ name: '(files\.[a-z_]+)'[^}]*?(?=, request:|\})/g)) found.set(match[1]!, match[0])
  return found
}

describe('owr-b-42: a presign takes no rate token, every store call does', () => {
  it('store.ts: presign_upload and presign_download carry signedHere: true; head, put, delete and read do not', () => {
    const ops = operationsOf(source('./store.ts'))
    for (const name of ['files.presign_upload', 'files.presign_download']) expect(ops.get(name), name).toContain('signedHere: true')
    for (const name of ['files.head', 'files.put', 'files.delete', 'files.read']) {
      expect(ops.has(name), name).toBe(true)
      expect(ops.get(name), name).not.toContain('signedHere')
    }
  })

  it('the r2 adapter makes both addresses with a local signature (getSignedUrl), no request to the store', () => {
    const r2 = source('../../adapters/r2/r2.ts')
    expect(r2).toContain("import { getSignedUrl } from '@aws-sdk/s3-request-presigner'")
    for (const method of ['async presignUpload(', 'async presignDownload(']) {
      const body = r2.slice(r2.indexOf(method), r2.indexOf('\n    },', r2.indexOf(method)))
      expect(body, method).toContain('getSignedUrl(')
      expect(body, method).not.toMatch(/client\.send\(/)
    }
  })

  it('the gateway skips ONLY the rate step for signedHere (the circuit check and the refusals stay above it)', () => {
    const gateway = source('../gateway/gateway.ts')
    const at = gateway.indexOf('if (operation.signedHere !== true) {')
    expect(at).toBeGreaterThan(0)
    expect(gateway.indexOf("refuse('account_paused'")).toBeLessThan(at)
    expect(gateway.indexOf('limits.check(limitsOf')).toBeLessThan(at)
    expect(gateway.slice(at, gateway.indexOf("refuse('rate_limited'", at))).toContain('limits.take(limitsOf')
  })
})
