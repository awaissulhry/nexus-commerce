import { describe, expect, it } from 'vitest'
import { MATERIAL_MEMO_CEILING_MS, SiteMemo, type SiteKey } from './material-memo'

/**
 * gh-s4-speed-material-memo (speed sweep S1c) — the floor's per-site memo of the live plan (./material-memo.ts): keyed by tenant,
 * company and site; at most 30 s old; another business day reads again; a drop (a plan event of the site) forgets it at once, also
 * a read the drop overtook. Every id is made up.
 */

const TENANT = '0190a000-0000-7000-8000-0000000c0001'
const COMPANY_A = '0190a000-0000-7000-8000-0000000c00a1'
const COMPANY_B = '0190a000-0000-7000-8000-0000000c00b1'
const SITE = '0190a000-0000-7000-8000-0000000c0051'
const A: SiteKey = { tenantId: TENANT, companyId: COMPANY_A, siteId: SITE }
const DAY = '2026-11-17'

function memo() {
  let now = 1_000
  let reads = 0
  const store = new SiteMemo<string>(MATERIAL_MEMO_CEILING_MS, () => now)
  const read = (value: string) => async () => {
    reads += 1
    return value
  }
  return { store, read, reads: () => reads, wait: (ms: number) => void (now += ms) }
}

describe('the floor material memo', () => {
  it('reads once per site within 30 s, and again from 30 s on', async () => {
    const { store, read, reads, wait } = memo()
    expect(await store.get(A, DAY, read('first'))).toBe('first')
    wait(MATERIAL_MEMO_CEILING_MS - 1)
    expect(await store.get(A, DAY, read('second'))).toBe('first')
    expect(reads()).toBe(1)
    wait(1)
    expect(await store.get(A, DAY, read('third'))).toBe('third')
    expect(reads()).toBe(2)
  })

  it('never shares a value between two companies or tenants, even with the same site id', async () => {
    const { store, read, reads } = memo()
    await store.get(A, DAY, read('company A'))
    expect(await store.get({ ...A, companyId: COMPANY_B }, DAY, read('company B'))).toBe('company B')
    expect(await store.get({ ...A, tenantId: COMPANY_B }, DAY, read('other tenant'))).toBe('other tenant')
    expect(await store.get(A, DAY, read('again'))).toBe('company A')
    expect(reads()).toBe(3)
  })

  it('reads again on another business day', async () => {
    const { store, read } = memo()
    await store.get(A, DAY, read('17th'))
    expect(await store.get(A, '2026-11-18', read('18th'))).toBe('18th')
  })

  it('forgets the site at once on a drop (a plan event), and only that site', async () => {
    const { store, read } = memo()
    const B = { ...A, companyId: COMPANY_B }
    await store.get(A, DAY, read('before'))
    await store.get(B, DAY, read('other'))
    store.drop(A)
    expect(store.holds(A)).toBe(false)
    expect(store.holds(B)).toBe(true)
    expect(await store.get(A, DAY, read('after'))).toBe('after')
  })

  it('keeps no value from a read the drop overtook, nor from a read that failed', async () => {
    const { store, read } = memo()
    let finish: (value: string) => void = () => {}
    const slow = store.get(A, DAY, () => new Promise<string>((resolve) => (finish = resolve)))
    store.drop(A)
    finish('read before the event')
    expect(await slow).toBe('read before the event')
    expect(store.holds(A)).toBe(false)
    await expect(store.get(A, DAY, () => Promise.reject(new Error('busy')))).rejects.toThrow('busy')
    expect(store.holds(A)).toBe(false)
    expect(await store.get(A, DAY, read('fresh'))).toBe('fresh')
  })
})
