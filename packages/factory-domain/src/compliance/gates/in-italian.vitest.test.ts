import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkInBoth, checkInItalian, notApplyingInBoth, saysCode, stopInBoth, stopInItalian, type StoppedAt } from './in-italian'

/** The stops of Compliance in Italian, out of the facts a check keeps: none is forgotten, none is half English, and old rows are read the same way. */
const ROOT = fileURLToPath(new URL('../../../../..', import.meta.url))
const files = (folder: string): string[] => readdirSync(folder).flatMap((name) => (statSync(join(folder, name)).isDirectory() ? files(join(folder, name)) : name.endsWith('.ts') && !name.includes('.test.') && !name.startsWith('in-italian') ? [join(folder, name)] : []))
/** Every `facts: { code: 'area.what' … }` the checks can write. */
const CODES = [...new Set(['packages/factory-domain/src/compliance/gates', 'apps/factory-api/src/modules/compliance'].flatMap((folder) => files(join(ROOT, folder))).flatMap((file) => {
  const source = readFileSync(file, 'utf8')
  if (!source.includes('CheckResult') && !file.endsWith('gates/facts.ts')) return []
  return [...source.matchAll(/'((?:certificate|gloveLevels|documents|doc|userInfo|label|operator|gpsr|market|artwork|reconciliation|claims|protection)\.[A-Za-z]+)'/g)].map((match) => match[1]!)
}))].filter((code) => !['certificate.coverage', 'certificate.gloveLevels', 'doc.languages', 'userInfo.languages', 'operator.role', 'gpsr.contact', 'label.artwork', 'label.reconciliation', 'claims.evidence'].includes(code))

const FACTS = { market: 'DE', destination: 'CH', languages: ['de', 'fr'], label: 'LBL-1', certificate: 'CERT-7', validTo: '2027-03-11', days: 12, daysLeft: 12, marking: '1KP', role: 'IMPORTER', country: 'PK', versionNo: 2, printed: 10, used: 7, spoiled: 1, returned: 0, difference: 2, claim: 'CLM-1', claims: ['CLM-1'], state: 'DRAFT', reasons: ['size_not_covered'], outcome: 'FAIL' }
const ENGLISH = /\b(the|and|is|not|has|no|for|with|label|certificate|issue|market|German|missing|needs|of)\b/i

describe('the stops of Compliance in Italian', () => {
  it('every code a check can write has its words', () => {
    expect(CODES.length).toBeGreaterThan(30)
    expect(CODES.filter((code) => !saysCode(code))).toEqual([])
  })

  it.each(CODES)('%s: whole sentences, no English, nothing empty', (code) => {
    for (const facts of [{ code, ...FACTS }, { code }]) {
      const said = checkInItalian(facts)!
      for (const words of [said.message, said.fix].filter((entry): entry is string => entry !== null)) {
        expect(words).toMatch(/\.$/)
        expect(words).not.toMatch(/undefined|null|NaN| {2}|\(\)| \./)
        expect(words.replace(/Compliance|GPSR|CERT-7|LBL-1|EN 13594/g, '')).not.toMatch(ENGLISH)
      }
    }
  })

  const shipment: StoppedAt = { gate: 'SHIPMENT', subjectType: 'Shipment', subjectNumber: 'SH-00091', marketCode: 'IT', requirement: { code: 'DOC-LANGUAGE', legalReference: 'Reg. (UE) 2016/425 art. 15' }, facts: { code: 'doc.missing', market: 'IT', languages: ['it'], check: 'doc.languages' } }
  it('a shipment that cannot leave: what, why, who, how, the law', () => {
    expect(stopInItalian(shipment)).toBe('La spedizione SH-00091 (Italia) non può partire: la dichiarazione di conformità non è emessa in italiano. Chi può risolverlo: Conformità. Come: emetti la dichiarazione di conformità in italiano (Conformità › Dichiarazioni e istruzioni). Requisito DOC-LANGUAGE (Reg. (UE) 2016/425 art. 15).')
  })
  it('an old row, stored in English with a code and one language: read by its code; one nobody knows shows what was stored', () => {
    const stored = 'The shipment to Italy cannot leave: the Declaration of Conformity has no Italian issue.'
    expect(stopInBoth(stored, { ...shipment, facts: { code: 'doc.missing', language: 'it' } })).toEqual({ en: stored, it: expect.stringContaining('la dichiarazione di conformità non è emessa in italiano') })
    expect(stopInBoth(stored, { ...shipment, facts: { code: 'long.ago' } })).toEqual({ en: stored, it: stored })
    expect(stopInBoth(stored, { ...shipment, facts: {} }).it).toBe(stored)
  })
  it('a work order with its colour and size; who protects the rider is said on the product', () => {
    const order: StoppedAt = { gate: 'WORK_ORDER_RELEASE', subjectType: 'WorkOrder', subjectNumber: 'WO-12', marketCode: null, requirement: { code: 'CERT-COVERAGE', legalReference: '' }, facts: { code: 'certificate.missing', reasons: ['certificate_expired'], colourway: 'BLK', size: '52' } }
    expect(stopInItalian(order)).toMatch(/^L’ordine di lavoro WO-12 \(BLK 52\) non può essere rilasciato: il certificato è scaduto\. Chi può risolverlo: Conformità\. Come: registra o rinnova/)
    expect(stopInItalian({ ...order, subjectType: 'JKT-100', subjectNumber: null })).toMatch(/^JKT-100 \(BLK 52\) non può/)
    expect(stopInItalian({ ...order, facts: { code: 'protection.notSaid' } })).toMatch(/Lo dice, sulla pagina del prodotto, chi può modificarlo\.$/)
  })
  it('both readers: the English is the stored one, word for word', () => {
    expect(checkInBoth({ message: 'No importer is named.', fix: 'name the importer.', facts: { code: 'operator.missing', role: 'IMPORTER' } })).toMatchObject({ message: { en: 'No importer is named.', it: 'Non è indicato nessun importatore.' }, fix: { en: 'name the importer.', it: expect.stringContaining('indica l’importatore') } })
    expect(notApplyingInBoth('For another company.', { status: 'ACTIVE', switchedOn: true, appliesFrom: null, appliesUntil: null, productTypes: [], ppeCategories: [], marketCode: null }).it).toBe('Vale per un’altra azienda.')
  })
})
