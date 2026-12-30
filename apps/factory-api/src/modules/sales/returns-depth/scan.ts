import { randomBytes } from 'node:crypto'
import { DomainError, InvalidStateError } from '@nexus/factory-domain/core/errors'
import { businessDate } from '@nexus/factory-domain/core/time'
import { addressLine, legalName, letterCompany } from '@nexus/factory-domain/documents/legal'
import type { DocumentLanguage, PostalAddress } from '@nexus/factory-domain/documents/model'
import { customerRefOrDash } from '@nexus/factory-domain/sales/customer-numbers'
import { rmaPapers } from '@nexus/factory-domain/sales/returns-depth/papers'
import { scanCodeFrom, scanCodeOf } from '@nexus/factory-domain/sales/returns-depth/rules'
import { SALES_RETURNS_MANAGE, SALES_RETURNS_VIEW } from '@nexus/factory-domain/sales/returns/permissions'
import type { FreightPayer, ReturnStatus } from '@nexus/factory-domain/sales/returns/rules'
import { command, type CommandCaller } from '../../../core/command'
import { serverClock } from '../../../core/time'
import { companyLegalOf } from '../../../platform/documents/documents'
import { officeReturn, returnSight } from '../returns/access'
import { policyOf } from '../returns/policy'
import { lockReturn, touchReturn } from '../returns/rma'
import { dayOrNull, readLines, RETURN_RECORD } from '../returns/store'
import { hiddenLinksOf, wallLinks, type HiddenLinks } from '../service/store'
import { renderRmaPapers } from './sheet-pdf'
import { companyZone } from '../../../core/zones'

/**
 * The scan code on the RMA papers (B-W2b-341; SAL-346 "Scannable code on RMA papers"; design floor.returnsin "The RMA sheet
 * or box label opens the right return"): the code printed as a Code 128 barcode on the RMA sheet and its box label, set
 * once (the guard: never changed), by chance: the customer reads it, so it says nothing of the office's RMA series (the brand
 * wall). The number on the papers is the customer's own ("#7"). The dock's "Scan the return" (GET /sales/returns/dock?code=, B-W2a-43's)
 * finds the return by its number or this code (`scanCodeWhere`).
 *
 *   POST /sales/returns/:returnId/scan-code  (sales.returns.manage) the code, made when the papers are printed the first
 *                                            time (AUTHORISED, RECEIVED or INSPECTED); a second call answers the same code
 *   GET  /sales/returns/:returnId/papers     (sales.returns.view) the RMA sheet with its box label (PDF), in the customer's
 *                                            language or the one asked; once the code is set
 */

/** The dock's find: a scanned or typed code that may be a scan code (capitals), as a where clause; none otherwise. */
export const scanCodeWhere = (value: string): { scanCode: string }[] => {
  const code = scanCodeOf(value)
  return code ? [{ scanCode: code }] : []
}

const PRINTABLE: readonly ReturnStatus[] = Object.freeze(['AUTHORISED', 'RECEIVED', 'INSPECTED'])

/** POST /sales/returns/:returnId/scan-code */
export async function setScanCode(caller: CommandCaller, returnId: string, body: { readonly version: number }, idempotencyKey?: string): Promise<{ scanCode: string; created: boolean }> {
  const { rma: seen } = await officeReturn(caller, returnId, SALES_RETURNS_MANAGE)
  if (seen.scanCode) return { scanCode: seen.scanCode, created: false }
  const { result } = await command(caller, { name: 'returnsDepth.setScanCode', idempotencyKey, input: { returnId, ...body } }, async (tools) => {
    const { tx } = tools
    const rma = await lockReturn(tools, seen.id, body.version, PRINTABLE, 'its papers are printed')
    if (rma.scanCode) return { scanCode: rma.scanCode, created: false }
    const candidates = Array.from({ length: 5 }, () => scanCodeFrom(randomBytes(10)))
    const taken = new Set((await tx.returnAuthorisation.findMany({ where: { scanCode: { in: candidates } }, select: { scanCode: true } })).map((row) => row.scanCode))
    const code = candidates.find((candidate) => !taken.has(candidate))
    if (!code) throw new DomainError('conflict', `No free scan code for return ${rma.number}: try again.`, undefined, { en: `No free scan code for return ${rma.number}: try again.`, it: `Nessun codice libero per il reso ${rma.number}: riprova.` })
    await touchReturn(tools, rma, { scanCode: code })
    tools.audit({ action: 'returnsDepth.setScanCode', recordType: RETURN_RECORD, recordId: rma.id, companyId: rma.companyId, siteId: rma.siteId, before: { scanCode: null }, after: { scanCode: code } })
    tools.emit({ type: 'return.scan_code_set', subject: rma.id, companyId: rma.companyId, siteId: rma.siteId, payload: { returnId: rma.id, number: rma.number, scanCode: code, partyId: rma.partyId /* B-SA-004b */ } })
    return { scanCode: code, created: true }
  })
  return result
}

const asAddress = (value: unknown): PostalAddress | null => {
  if (value === null || typeof value !== 'object') return null
  const entry = value as Record<string, unknown>
  return typeof entry.line1 === 'string' && typeof entry.postalCode === 'string' && typeof entry.city === 'string' && typeof entry.country === 'string'
    ? { line1: entry.line1, line2: typeof entry.line2 === 'string' ? entry.line2 : null, postalCode: entry.postalCode, city: entry.city, province: typeof entry.province === 'string' ? entry.province : null, country: entry.country }
    : null
}

/** FR-1h: the links one of two readers may not see. */
const eitherHides = (one: HiddenLinks, other: HiddenLinks): HiddenLinks => ({ serials: new Set([...one.serials, ...other.serials]), batches: new Set([...one.batches, ...other.batches]) })

/** GET /sales/returns/:returnId/papers */
export async function rmaPapersPdf(caller: CommandCaller, returnId: string, query: { readonly language?: DocumentLanguage | undefined }): Promise<{ pdf: Buffer; fileName: string }> {
  const { context, rma } = await officeReturn(caller, returnId, SALES_RETURNS_VIEW)
  if (!rma.scanCode) throw new InvalidStateError(`Return ${rma.number} has no scan code yet: print its papers from the return (it is given one then).`, `Il reso ${rma.number} non ha ancora un codice da leggere: stampa i suoi fogli dalla pagina del reso, e lo riceve.`)
  const company = await companyLegalOf(caller, rma.companyId)
  const facts = await caller.withClient(async (client) => ({
    zone: await companyZone(client, rma.companyId), // the paper's day is its company's
    site: await client.site.findUnique({ where: { id: rma.siteId }, select: { name: true, address: true } }),
    party: await client.party.findUnique({ where: { id: rma.partyId }, select: { legalName: true, language: true } }),
    lines: await readLines(client, rma.id),
    policy: rma.policyId ? await client.returnPolicy.findUnique({ where: { id: rma.policyId }, select: { name: true, conditions: true, freightPaidBy: true, withdrawalWords: true } }) : null,
    fallback: rma.policyId ? null : await policyOf(client, rma.companyId),
  }))
  // FR-1h (the brand wall): the papers go to the customer, printed by this person: no serial or batch of ours that either may not see.
  const hidden = await caller.withClient(async (client) => eitherHides(await hiddenLinksOf(client, returnSight(context), facts.lines), await hiddenLinksOf(client, { partyId: rma.partyId }, facts.lines)))
  const language: DocumentLanguage = query.language ?? (facts.party?.language === 'en' ? 'en' : 'it')
  const address = asAddress(facts.site?.address)
  const papers = rmaPapers({
    language,
    date: businessDate(serverClock.now(), facts.zone),
    company: letterCompany(company, language),
    number: customerRefOrDash('RETURN', rma.customerSeq),
    scanCode: rma.scanCode,
    customer: { name: facts.party?.legalName ?? '', reference: rma.customerRef },
    sendTo: { name: facts.site?.name ?? legalName(company, language), address: address ? addressLine(address, language) : null },
    authorisedOn: rma.authorisedAt ? businessDate(rma.authorisedAt, facts.zone) : null,
    goodsDueBy: dayOrNull(rma.goodsDueBy),
    freightPaidBy: (facts.policy?.freightPaidBy ?? facts.fallback?.freightPaidBy ?? null) as FreightPayer | null,
    lines: facts.lines.map((line) => {
      const links = wallLinks(line, hidden)
      return { seq: line.seq, description: line.description, said: line.reasonNote, size: line.size, quantity: line.quantity, serial: links.garmentSerial ?? line.serial, lot: links.garmentBatch ?? links.batchNumber }
    }),
    policyName: facts.policy?.name ?? null,
    conditions: facts.policy ? facts.policy.conditions : (facts.fallback?.conditions ?? null),
    withdrawal: rma.withdrawal ? { words: facts.policy?.withdrawalWords ?? null } : null,
  })
  return { pdf: await renderRmaPapers(papers), fileName: papers.fileName }
}
