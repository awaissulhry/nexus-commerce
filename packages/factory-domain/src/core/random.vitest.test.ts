import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createIdGenerator, isUuid } from './ids'
import { fillRandom } from './random'

describe('owr-b-50: random bytes from Web Crypto', () => {
  it('fills the whole buffer, also past the 65 536 bytes one getRandomValues call takes', () => {
    const bytes = new Uint8Array(70_000)
    fillRandom(bytes)
    // the chance that 1 000 random bytes in the second call's part are all zero is nil
    expect(bytes.subarray(69_000).some((byte) => byte !== 0)).toBe(true)
    expect(bytes.subarray(0, 1_000).some((byte) => byte !== 0)).toBe(true)
  })

  it('two fills differ, and the default id generator still makes UUIDs', () => {
    const a = new Uint8Array(16)
    const b = new Uint8Array(16)
    fillRandom(a)
    fillRandom(b)
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false)
    const next = createIdGenerator()
    expect(isUuid(next())).toBe(true)
  })

  it('the modules the web reaches import no node:crypto (it would pull Next\'s crypto polyfill, 441 KB, into every office page)', () => {
    const webReaches = ['./ids.ts', './random.ts', '../threads/rules.ts', '../privacy/notices.ts', '../insights/attention.ts', '../links/password.ts', '../safety/ppe/rules.ts']
    for (const file of webReaches) {
      expect(readFileSync(new URL(file, import.meta.url), 'utf8'), file).not.toMatch(/from '(node:)?crypto'/)
    }
  })
})
