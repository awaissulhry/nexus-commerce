import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s1-14 (look cv-C5; prototype chat.js:31 `chatThreads` over `ordersFor(door)`): the portal's chat list holds the chats of the requests
 * the Orders page lists — a draft (for its keeper) and a sent request with no order yet. A request taken back or deleted (WITHDRAWN) and a
 * refused one leave the list, in both parts of the read (the chats with a shared message and the quiet ones). A unit test: it reads the
 * source only (the PostgreSQL walls stay in portal-conversations.pg.vitest.test.ts, run at the very end).
 */
const source = readFileSync(new URL('./conversations.ts', import.meta.url), 'utf8')

describe('owr-s1-14 — the portal chat list leaves out withdrawn and refused requests', () => {
  it('ONE list of the request states the portal lists: DRAFT and SENT', () => {
    expect(source).toContain("export const PORTAL_LISTED_REQUEST_STATES = ['DRAFT', 'SENT'] as const")
  })
  it('part 1 (a shared message): a request only while it has no order AND is a draft or sent', () => {
    expect(source).toContain('where: { id: { in: requestIds }, salesOrderId: null, status: { in: [...PORTAL_LISTED_REQUEST_STATES] } }')
  })
  it('part 2 (no message yet): a sent request, or a draft for its keeper — never "any status but DRAFT"', () => {
    expect(source).toContain("const draftRule = anyOf([{ status: 'SENT' }, { AND: [{ status: 'DRAFT' }, scopeWhere(actor, PORTAL_ORDER_DRAFTS_EDIT, ORDER_COLUMNS)] }])")
    expect(source).not.toContain("{ status: { not: 'DRAFT' } }")
  })
  it('the office list already names only SENT requests with no order (unchanged)', () => {
    expect(source).toMatch(/a request only while it is SENT with no order yet/)
  })
})
