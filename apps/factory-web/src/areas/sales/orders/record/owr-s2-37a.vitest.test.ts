import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { customerNameOf } from './customer-name'

/**
 * owr-s2-37a — look round 6 on the office ORDER page's parts (LF2/look/S2.md "Real-side round 6", its "Next PR — S2's" items 2 (part),
 * 8, 9 (part), 10, 11, 12). Built by S4 for S2. Written by the builder; run through heavy.sh before READY.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

// ---- step 1: C-name — the customer's SHORT name wherever the design writes `custOf(o).name` ("Seed Racing") -----------------------
describe('owr-s2-37a step 1: the customer\'s short name (the trade name, else the legal name) on the order page', () => {
  const party = { code: 'SEED-C1', legalName: 'Seed Customer One S.r.l.', tradeName: 'Seed Racing' }
  it('ONE rule: the trade name, else the legal name; a blank trade name is no name; no customer: null', () => {
    expect(customerNameOf({ party })).toBe('Seed Racing')
    expect(customerNameOf({ party: { ...party, tradeName: null } })).toBe('Seed Customer One S.r.l.')
    expect(customerNameOf({ party: { code: party.code, legalName: party.legalName } })).toBe('Seed Customer One S.r.l.') // an older read: no tradeName
    expect(customerNameOf({ party: { ...party, tradeName: '   ' } })).toBe('Seed Customer One S.r.l.')
    expect(customerNameOf({ party: null })).toBeNull()
  })

  it('the rule is the domain\'s (never a copy): the helper delegates to partyNameOf', () => {
    const helper = read('./customer-name.ts')
    expect(helper).toContain("import { partyNameOf } from '@nexus/factory-domain/threads/chat/conversations'")
    expect(helper).toContain('partyNameOf({ legalName: order.party.legalName, tradeName: order.party.tradeName ?? null })')
  })

  it('Order facts CUSTOMER and Linked records\' Customer › say the short name (prototype rec.js:110, :118)', () => {
    expect(read('./view/overview/FactsCard.tsx')).toContain('<dd>{order.party ? <>{customerNameOf(order)} <span className="fw-flow-code">{order.party.code}</span></> : \'—\'}</dd>')
    expect(read('./view/overview/LinkedCard.tsx')).toContain('{words.door(customerNameOf(order) ?? order.party.legalName)}')
    // "Waiting on <customer>" on the Overview's Asks & changes too (prototype rec.js:528 waitingGroups, both tabs).
    expect(read('./view/overview/RequestsCard.tsx')).toContain("const customer = customerNameOf(order) ?? ''")
  })

  it('the Changes tab: Waiting, the agreement, the history and the freeze name the short name (prototype rec.js:528, :590, :592)', () => {
    for (const file of ['WaitingSection', 'AgreementSection', 'HistorySection', 'FreezeSection']) {
      const source = read(`./changes/view/${file}.tsx`)
      expect(source, file).toContain("customerNameOf(order) ?? ''")
      expect(source, file).not.toContain("order.party?.legalName ?? ''")
    }
  })

  it('M-59 "Who can see it" (the Files tab hands the window its party) and Money\'s "All money of …" say the short name', () => {
    expect(read('./view/FilesTab.tsx')).toContain('const party = order.party ? { name: customerNameOf(order) ?? order.party.legalName } : null')
    const invoices = read('./money/view/InvoicesSection.tsx')
    expect(invoices).toContain("t('money.allMoney', { customer: customerNameOf(order) ?? order.party.legalName })")
    expect(invoices).not.toContain("t('money.allMoney', { customer: order.party.legalName })")
  })

  it('brand wall: the name is the order\'s OWN customer (the order read\'s party), no new read and no other party', () => {
    for (const file of ['./customer-name.ts', './view/overview/FactsCard.tsx', './view/overview/LinkedCard.tsx']) expect(read(file), file).not.toMatch(/fetch\(|api\.(get|post)|parties\//)
  })
})
