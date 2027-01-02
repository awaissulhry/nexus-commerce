import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { recordPageOf } from '../../shell/nav/portal-nav'
import { decideOf } from './model'

/**
 * Glitch hunt C12 (2026-12-07, BASE's page sweep): a portal task row, the bell and every mail of an approval lead to
 * `/open/ApprovalRequest/<id>`, which read "Record not found" (no record page, no partner view). Now the record page is Waiting for you
 * with `?decide=<id>`, and the answer window opens on it — for a brand, and (lead 43's pick A) for a supplier or a workshop: the same
 * page; the API reads only the person's own party's requests (its PG wall pin: approvals-out/supplier-waiting.pg). Made-up ids only.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const ID = '0b0b0b0b-0000-4000-8000-000000000001'

describe('an approval link opens its answer window', () => {
  it('the address names one request by its id; anything else names none', () => {
    expect(decideOf(new URLSearchParams(`decide=${ID}`))).toBe(ID)
    expect(decideOf(new URLSearchParams('decide=not-an-id'))).toBeNull()
    expect(decideOf(new URLSearchParams(''))).toBeNull()
    expect(decideOf(null)).toBeNull()
  })

  it('the link of every kind that is asked approvals leads there; a guest has no such page', () => {
    for (const kind of ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR'] as const) expect(recordPageOf([kind], 'ApprovalRequest', ID)).toBe(`/waiting?decide=${ID}`)
    expect(recordPageOf(['GUEST'], 'ApprovalRequest', ID)).toBeNull()
  })

  it('the Waiting route lets a supplier and a workshop in, never a guest; the page opens the window from the address once read', () => {
    const route = read('../../../app/(portal)/p/[party]/waiting/page.tsx')
    expect(route).toContain("if (kinds.includes('CUSTOMER')) return <CustomerHome />")
    expect(route).toContain("kinds.includes('SUPPLIER') || kinds.includes('SUBCONTRACTOR')")
    expect(route).not.toContain("'GUEST'")
    const page = read('./WaitingPage.tsx')
    expect(page).toContain('const asked = decideOf(search)')
    expect(page).toContain("if (!asked || list.state !== 'ready' || openedFromAddress.current === asked) return")
    expect(page).toContain('if (asked) router.replace(pathname, { scroll: false })')
    // Closed and pressed again: the same link opens it again, here and on the customer's Home.
    expect(page).toContain('if (!asked) openedFromAddress.current = null')
    expect(read('../home/CustomerHome.tsx')).toContain('if (!decide) decided.current = null')
  })
})
