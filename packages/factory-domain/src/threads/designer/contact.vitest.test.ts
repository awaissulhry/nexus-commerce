import { describe, expect, it } from 'vitest'
import { templateOf } from '../../auth/roles/templates'
import type { Actor, Permission } from '../../core/permissions'
import { closedToDesigner, CONTACT_RECORDS, CONTACT_STEPS, CONTACT_WORDS, designsSomewhere, isContactRecord, isFactoryDesigner, knownToCustomer, readsCustomerWords, seesDesignAnswer, tellsCustomer } from './contact'

/** The wall between the factory's designers and its customers: who is one, what they read, what reaches the customer. Made-up ids only. */
const BRAND = '0190f0e2-1111-7000-8000-000000000001'
const OTHER = '0190f0e2-1111-7000-8000-000000000002'
const at = (partyId: string) => ({ companyId: null, siteId: null, partyId })
const person = (permissions: readonly string[], parties: 'all' | readonly string[] = 'all', audience: Actor['audience'] = 'office'): Actor => ({ audience, tenantId: 't', grants: [{ permissions: permissions as Permission[], companies: 'all', sites: 'all', parties }] }) as Actor
const DESIGNER = templateOf('designer')!.permissions as readonly string[]

describe('who is a factory designer', () => {
  it('the ready-made role is; every other office role is not', () => {
    expect(isFactoryDesigner(person(DESIGNER), at(BRAND))).toBe(true)
    for (const key of ['owner', 'sales', 'production_manager', 'finance']) {
      const role = templateOf(key)
      if (role) expect(isFactoryDesigner(person(role.permissions as readonly string[]), at(BRAND)), key).toBe(false)
    }
  })

  it('one who also sees every order of the place is none there; the other customer keeps them out', () => {
    const both = { ...person(DESIGNER), grants: [...person(DESIGNER).grants, ...person(['orders.view'], [BRAND]).grants] } as Actor
    expect(isFactoryDesigner(both, at(BRAND))).toBe(false)
    expect(isFactoryDesigner(both, at(OTHER))).toBe(true)
    expect(designsSomewhere(both)).toBe(true)
  })

  it("the customer's OWN designer (a portal login) is not meant", () => {
    const theirs = person(DESIGNER, [BRAND], 'partner')
    expect(isFactoryDesigner(theirs, at(BRAND))).toBe(false)
    expect(readsCustomerWords(theirs, 'SalesOrder', at(BRAND))).toBe(true)
  })
})

describe('what a designer reads and sends', () => {
  const designer = person(DESIGNER)
  it('starts with no contact: no shared word on any record, and nothing they send reaches the customer', () => {
    for (const record of ['SalesOrder', 'PortalOrderRequest', 'Party', 'ChatGroup', 'Inquiry', 'SampleRound', 'Project', 'Style', 'Complaint']) {
      expect(readsCustomerWords(designer, record, at(BRAND)), record).toBe(false)
      expect(tellsCustomer(designer, record, at(BRAND)), record).toBe(false)
    }
  })

  it('PASS opens nothing by itself (the office passes each word on); WRITE opens the order and the sent order, never a group, a general chat, a sample or a project', () => {
    for (const record of ['SalesOrder', 'Party', 'ChatGroup']) expect(tellsCustomer(designer, record, at(BRAND), 'PASS'), record).toBe(false)
    for (const record of CONTACT_RECORDS) expect(tellsCustomer(designer, record, at(BRAND), 'WRITE'), record).toBe(true)
    for (const record of ['Party', 'ChatGroup', 'Inquiry', 'SampleRound', 'Project']) {
      expect(isContactRecord(record), record).toBe(false)
      expect(tellsCustomer(designer, record, at(BRAND), 'WRITE'), record).toBe(false)
    }
  })

  it("a customer's general conversation is closed to them, to read and to write; an order's is not", () => {
    for (const permission of ['threads.read', 'threads.post'] as Permission[]) {
      expect(closedToDesigner(designer, permission, 'Party', at(BRAND))).toBe(true)
      expect(closedToDesigner(designer, permission, 'SalesOrder', at(BRAND))).toBe(false)
      expect(closedToDesigner(person(templateOf('sales')!.permissions as readonly string[]), permission, 'Party', at(BRAND))).toBe(false)
    }
  })

  it('the office is never locked out: everybody else reads and answers every conversation as before', () => {
    const sales = person(templateOf('sales')!.permissions as readonly string[])
    for (const record of ['SalesOrder', 'Party', 'ChatGroup', 'Project']) expect(readsCustomerWords(sales, record, at(BRAND)), record).toBe(true)
  })
})

it('the customer\'s "change it" is for the office: a designer sees it once passed on, or where they read the customer\'s words; a plain yes is no secret', () => {
  for (const status of ['REFUSED', 'APPROVED_WITH_CHANGES']) {
    expect(seesDesignAnswer(status, { words: false }), status).toBe(false)
    expect(seesDesignAnswer(status, { words: false, passed: true }), status).toBe(true)
    expect(seesDesignAnswer(status, { words: true }), status).toBe(true)
  }
  for (const status of ['OPEN', 'APPROVED']) expect(seesDesignAnswer(status, { words: false }), status).toBe(true)
})

it('a customer knows a designer by name only while the office lets them write to it', () => {
  expect(CONTACT_STEPS.map((step) => knownToCustomer({ designer: true, step }))).toEqual([false, false, true])
  expect(knownToCustomer({ designer: true })).toBe(false)
  expect(knownToCustomer({ designer: false })).toBe(true)
})

it('every refusal is there in both languages and names no customer', () => {
  for (const [key, words] of Object.entries(CONTACT_WORDS)) {
    expect(words.it.length > 0 && words.en.length > 0, key).toBe(true)
    expect(`${words.it}${words.en}`, key).not.toContain('{')
  }
})
