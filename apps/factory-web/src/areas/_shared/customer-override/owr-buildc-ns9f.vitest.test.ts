import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { overrideRequestSchema } from './api'
import { decideBodyOf, factsOf } from './model'

/**
 * owr-buildc-ns9f (no-stops § 3, design/order-workflow-rest-2026-11-29/no-stops-2026-12-05/plan-BUILD-C.md PR 3; the Owner 2026-12-05): the
 * customer said yes by mail or on a PDF. "Decide for <customer>" now keeps that mail or PDF with the answer — optional, never a new stop:
 * added to the request for the office only (a price reader may mark "This file has prices"), once, then named by the decision; "Their
 * mail: <name>" opens it, one click from the yes.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
const words = (locale: 'en' | 'it'): Record<string, Record<string, string>> => JSON.parse(read(`../../../../messages/${locale}/customer-override.json`)) as Record<string, Record<string, string>>
const MAIL = { fileId: '0190f0e2-8181-7000-8000-00000000e001', name: 'Made-up mail of the buyer.pdf' }

describe('owr-buildc-ns9f: the customer’s mail or PDF with the yes we record', () => {
  it('the decision names the file only when one was added', () => {
    const draft = { decision: 'APPROVED' as const, answer: '', reason: ' Made-up: their buyer said yes by mail. ', typedName: ' Made-up Person ' }
    expect(decideBodyOf({ version: 3 }, draft, null, MAIL.fileId)).toEqual({ version: 3, decision: 'APPROVED', typedName: 'Made-up Person', reason: 'Made-up: their buyer said yes by mail.', evidenceFileId: MAIL.fileId })
    expect(decideBodyOf({ version: 3 }, draft)).not.toHaveProperty('evidenceFileId')
  })

  it('what was done names the kept mail (none from an older API, or when none was kept)', () => {
    const decided = (evidence: unknown) => factsOf({ decidedForParty: { byName: 'Made-up Person', reason: 'Made-up: by mail.', ...(evidence === undefined ? {} : { evidence }) } as never, reversed: null, override: null })
    expect(decided(MAIL)).toEqual([{ kind: 'decidedFor', name: 'Made-up Person', reason: 'Made-up: by mail.', heard: null, evidence: { ...MAIL, locked: false } }])
    expect(decided(null)[0]).toMatchObject({ evidence: null })
    expect(decided(undefined)[0]).toMatchObject({ evidence: null })
    // The money wall (B-CP-014): a priced mail for a reader who sees no prices comes locked, without its name.
    expect(decided({ fileId: MAIL.fileId, name: '', locked: true })[0]).toMatchObject({ evidence: { fileId: MAIL.fileId, name: '', locked: true } })
  })

  it('the read takes the kept mail, and an older answer without it', () => {
    const base = { id: 'r', companyId: 'c', kind: 'PROOF', record: { type: 'SalesOrderLine', id: 'l', words: { it: 'x', en: 'x' } }, party: { id: 'p', name: 'x' }, question: 'q', dueAt: '2026-12-09T10:00:00Z', status: 'APPROVED', answer: null, reversed: null, override: null, askedBy: null, may: { withdraw: false, decideForParty: false, reverse: false }, version: 2 }
    expect(overrideRequestSchema.parse({ ...base, decidedForParty: { byName: null, reason: 'x', evidence: MAIL } }).decidedForParty?.evidence).toEqual(MAIL)
    expect(overrideRequestSchema.parse({ ...base, decidedForParty: { byName: null, reason: 'x' } }).decidedForParty?.evidence).toBeUndefined()
  })

  it('the file goes up for the office only, on THIS request, once — a second send names it; a file the scan holds is said', () => {
    const api = read('./api.ts')
    expect(api).toContain("record: { type: 'ApprovalRequest', id: request.id },")
    expect(api).toContain("visibility: ['OFFICE'],")
    expect(api).toContain('...(priced ? { priced: true } : {}),')
    expect(api).toContain("return { kind: 'added', fileId: done.file.id, held: done.file.status !== 'AVAILABLE' }")
    const part = read('./CustomerOverride.tsx')
    expect(part).toContain('let evidenceFileId = current.evidence?.fileId ?? null')
    expect(part).toContain('if (current.evidence && evidenceFileId === null) {')
    expect(part).toContain("said({ key: 'evidence.held', params: { name: current.evidence.file.name } })")
    expect(part).toContain("decideBodyOf(request, { ...current.draft, decision }, override, evidenceFileId, request.alone === 'MAY')")
    // optional: the field has no `required`; the prices tick only for a price reader, fixed once the file is added
    expect(part).toContain("<Field label={t('decide.evidence')} hint={t('decide.evidenceHint', { customer })}>")
    expect(part).toContain("{dialog.evidence && seesPrices ? <Checkbox label={t('decide.evidencePriced')}")
    expect(part).toContain("const seesPrices = session.permissions.includes('money.price')")
    // "Their mail: <name>" opens it (a presigned link, the office's own read)
    expect(part).toContain("{t('fact.evidence', { name: evidence.name })}")
    expect(part).toContain("void evidenceLink(api, fileId).then((url) => window.open(url, '_blank', 'noopener'), () => undefined)")
    // a locked (priced) mail is said, never opened
    expect(part).toContain("if (evidence.locked) {")
    expect(part).toContain("<p className=\"fw-cov-text\">{t('fact.evidenceLocked')}</p>")
  })

  it('the words, en + it', () => {
    for (const locale of ['en', 'it'] as const) {
      const w = words(locale)
      for (const [group, key] of [['decide', 'evidence'], ['decide', 'evidenceHint'], ['decide', 'evidencePick'], ['decide', 'evidencePriced'], ['evidence', 'refused'], ['evidence', 'held'], ['evidence', 'failed'], ['fact', 'evidence'], ['fact', 'evidenceLocked']] as const) {
        expect(w[group]?.[key]?.trim(), `${locale} ${group}.${key}`).toBeTruthy()
      }
    }
    expect([words('en').decide!.evidence, words('it').decide!.evidence]).toEqual(['Their mail or PDF (optional)', 'La loro mail o il PDF (facoltativo)'])
    expect([words('en').fact!.evidence, words('it').fact!.evidence]).toEqual(['Their mail: {name}', 'La loro mail: {name}'])
  })
})
