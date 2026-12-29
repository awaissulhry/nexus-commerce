import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PARTNER_ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { PORTAL_RECORD_TYPES } from '@nexus/factory-domain/portal/records'
import { GROUPS_OF_KIND } from '@nexus/factory-domain/search/partner/contracts'
import { THREAD_RECORDS } from '../../threads/records'
import { indexerFiles } from '../indexer-files'
import { definePartnerView, PartnerViewConfigError } from './view'
import { partnerViewOf, PARTNER_VIEWS, viewFits } from './views'

/**
 * The partner views (B-W2b-168) against the rest of the platform, without a database: each names a record the partner
 * role reads (factory-db ownership: a select grant for factory_partner_runtime), a record that has a thread, and — when
 * it is searched — a record the office index holds and a group its partner kinds' portals show.
 */

const OWNERSHIP = fileURLToPath(new URL('../../../../../../packages/factory-db/ownership/', import.meta.url))
const SRC = fileURLToPath(new URL('../../..', import.meta.url))

function partnerReadable(): Set<string> {
  const models = new Set<string>()
  for (const file of readdirSync(OWNERSHIP).filter((name) => name.endsWith('.json'))) {
    const json = JSON.parse(readFileSync(`${OWNERSHIP}${file}`, 'utf8')) as { models?: Record<string, { access?: Record<string, { privileges?: string[] }> }> }
    for (const [model, spec] of Object.entries(json.models ?? {})) if (spec.access?.factory_partner_runtime?.privileges?.includes('select')) models.add(model)
  }
  return models
}

const indexedTypes = (): Set<string> => new Set(indexerFiles(SRC).map((file) => readFileSync(file, 'utf8').match(/recordType: '([A-Za-z]+)'/)?.[1] ?? ''))

// ---- B-TH-073: the one view of a record the partner role cannot read — a brand's own private-label style (factory-db grants
// the partner role no Style read; no schema change in TH-5). It reads the party in the partner scope first, then the styles in
// the tenant scope kept to the private label naming that party (views/style.ts). Any other view must be partner-readable.
const TENANT_READ_VIEWS: Readonly<Record<string, { readonly file: string; /** The words of the read that keep it to the party. */ readonly keeps: RegExp }>> = Object.freeze({
  Style: { file: 'views/style.ts', keeps: /brandPartyId: partyId/ },
  // Our claims on a supplier: the partner role has no read of them, because their row holds the credit we expect.
  SupplierClaim: { file: 'views/supplier-claim.ts', keeps: /where: \{ id: \{ in: \[\.\.\.ids\] \}, partyId, status:/ },
})
// ---- end B-TH-073

describe('the partner views', () => {
  it('are the kinds the portal opens; the news of any other leads to the conversation with us (factory-domain portal/records)', () => {
    expect(PARTNER_VIEWS.map((view) => view.recordType).sort()).toEqual([...PORTAL_RECORD_TYPES])
  })

  it('name only records the partner role reads and that have a thread', () => {
    const readable = partnerReadable()
    for (const view of PARTNER_VIEWS) {
      // ---- B-TH-073: a tenant-read view: the partner role truly cannot read it, and its file keeps the read to the party's own.
      const tenantRead = Object.hasOwn(TENANT_READ_VIEWS, view.recordType) ? TENANT_READ_VIEWS[view.recordType] : undefined
      if (tenantRead) {
        expect(readable.has(view.recordType), `${view.recordType}: read in the tenant scope only because the partner role cannot`).toBe(false)
        const source = readFileSync(fileURLToPath(new URL(tenantRead.file, import.meta.url)), 'utf8')
        expect(source, `${view.recordType}: the party is read in the partner scope first`).toMatch(/client\.party\.findMany/)
        expect(source, `${view.recordType}: the tenant read keeps to the party's own`).toMatch(tenantRead.keeps)
        expect(Object.hasOwn(THREAD_RECORDS, view.recordType), `${view.recordType}: it has a thread`).toBe(true)
        continue
      }
      // ---- end B-TH-073
      expect(readable.has(view.recordType), `${view.recordType}: the partner role reads it`).toBe(true)
      expect(Object.hasOwn(THREAD_RECORDS, view.recordType), `${view.recordType}: it has a thread`).toBe(true)
    }
  })

  it('a searched view is in the office index and in a group of each of its kinds’ portals', () => {
    const indexed = indexedTypes()
    for (const view of PARTNER_VIEWS.filter((entry) => entry.group !== null)) {
      expect(indexed.has(view.recordType), `${view.recordType}: an indexer holds it`).toBe(true)
      for (const kind of view.kinds) expect(GROUPS_OF_KIND[kind], `${view.recordType} for ${kind}`).toContain(view.group)
    }
  })

  it('finds a view by type and fits it to the person’s kinds (fail closed)', () => {
    expect(partnerViewOf('PurchaseOrder')?.group).toBe('pos')
    expect(partnerViewOf('WorkOrder')).toBeUndefined()
    expect(viewFits(partnerViewOf('PurchaseOrder')!, ['CUSTOMER'])).toBe(false)
    expect(viewFits(partnerViewOf('Ddt')!, ['SUBCONTRACTOR'])).toBe(true)
    expect(viewFits(partnerViewOf('Party')!, [])).toBe(false)
    // An invoice is found only with the price grain; no supplier or workshop view asks one (Owner answer C2).
    expect(partnerViewOf('Invoice')?.grain).toBe('price')
    // B-TH-073: a customer's own styles and sample rounds, in the Samples group; never a supplier's or a workshop's.
    for (const type of ['Style', 'SampleRound']) {
      expect(partnerViewOf(type)?.group, type).toBe('samples')
      expect(viewFits(partnerViewOf(type)!, ['CUSTOMER']), type).toBe(true)
      expect(viewFits(partnerViewOf(type)!, ['SUPPLIER', 'SUBCONTRACTOR', 'GUEST']), type).toBe(false)
    }
    // B-TH-069: a project, in the Projects group of a customer's, a supplier's and a workshop's portal (one outside company each).
    expect(partnerViewOf('Project')?.group).toBe('projects')
    expect(viewFits(partnerViewOf('Project')!, ['SUPPLIER'])).toBe(true)
    expect(viewFits(partnerViewOf('Project')!, ['GUEST'])).toBe(false)
    for (const view of PARTNER_VIEWS.filter((entry) => entry.kinds.includes('SUPPLIER') || entry.kinds.includes('SUBCONTRACTOR'))) expect(view.grain).toBeUndefined()
    // B-TH-081: a customer's repair, in the Returns group of a customer's portal only (its thread on the portal repair page).
    expect(partnerViewOf('RepairOrder')?.group).toBe('returns')
    expect(viewFits(partnerViewOf('RepairOrder')!, ['CUSTOMER'])).toBe(true)
    expect(viewFits(partnerViewOf('RepairOrder')!, ['SUPPLIER', 'SUBCONTRACTOR', 'GUEST'])).toBe(false)
  })

  it('refuses a view without a model name or a partner kind', () => {
    const read = async () => []
    expect(() => definePartnerView({ recordType: 'sales order', group: 'orders', kinds: ['CUSTOMER'], read })).toThrow(PartnerViewConfigError)
    expect(() => definePartnerView({ recordType: 'SalesOrder', group: 'orders', kinds: [], read })).toThrow(PartnerViewConfigError)
    // a searched record without the right that opens its page would be found by everybody of the party
    expect(() => definePartnerView({ recordType: 'SalesOrder', group: 'orders', kinds: ['CUSTOMER'], read })).toThrow(PartnerViewConfigError)
  })

  it('every searched view names a portal right that some role of its kinds holds', () => {
    const held = new Set<string>(PARTNER_ROLE_TEMPLATES.flatMap((role) => [...role.permissions]))
    for (const view of PARTNER_VIEWS.filter((entry) => entry.group !== null)) {
      expect(view.rights?.length ?? 0, view.recordType).toBeGreaterThan(0)
      for (const right of view.rights ?? []) expect(held.has(right), `${view.recordType}: ${right}`).toBe(true)
    }
  })
})
