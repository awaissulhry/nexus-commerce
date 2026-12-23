import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { ERASED_NAME, KEPT_WHY_WORDS } from '@nexus/factory-domain/privacy/retention/erasure'
import { LEAST_KEEP_MONTHS, SUGGESTED_KEEP_MONTHS } from '@nexus/factory-domain/privacy/retention/retention'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedSalesIntake } from '../../../../../packages/factory-db/seed/sales-intake'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { addRole, addUser, Browser, enrolTotp, startHarness, stepUp, type Harness, type TestTenant } from '../auth/sessions/testing/harness'
import { applySystemRoleChanges, systemRoleChanges } from '../auth/roles/system-roles'
import { signedAnswers } from './erasure/sources/answers'
import { personFacts } from './erasure/sources/person'
import { runRetentionSweeps } from './retention/sweep'

/**
 * The proof of an answer is not kept for ever: the hashed address and the browser beside the name a customer signed with (ApprovalRequest,
 * LinkEvidence). On a PostgreSQL 17 from the migrations, with the real guards, through the app's own routes. Two people of
 * one customer; every person, address and word is made up.
 *
 *   the keeping rule   reports until a person switches it on; then it empties the two columns of what is older than its time, and nothing else
 *   the database       lets them go in no other way: no hand, no call of the door outside such a sweep, never another column
 *   the data package   what this person signed, could take back, and did with their links; nothing of their colleague
 *   the erasure        the answers that stand are kept with their reason; one that waited holds nothing any more, one that waits is kept too
 */
let h: Harness
const NS = 'kept-answers'
const T = seedUuid(NS, 'tenant')
const companyA = seedUuid(NS, 'company:A')
const companyB = seedUuid(NS, 'company:B')
type Json = Record<string, any>
const admin = async <R = Json>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const quiet = { info() {}, warn() {}, error() {} }

/** A made-up row of long ago, with the guards off for this one row. */
async function row(table: string, values: Record<string, unknown>): Promise<string> {
  const full: Record<string, unknown> = { id: newId(), tenantId: T, ...values }
  const columns = Object.keys(full).map((column) => `"${column}"`).join(', ')
  await admin('BEGIN')
  try {
    await admin("SET LOCAL session_replication_role = 'replica'")
    await admin(`INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, [JSON.stringify(full)])
    await admin('COMMIT')
  } catch (error) {
    await admin('ROLLBACK')
    throw error
  }
  return full.id as string
}
const rowOf = async (table: string, id: string): Promise<Json> => (await admin(`SELECT to_jsonb(t) AS row FROM "${table}" t WHERE id = $1`, [id]))[0]!.row

let desk: { browser: Browser; secret: string }
let keys = 0
async function ok(method: 'GET' | 'POST' | 'PATCH', url: string, body?: unknown, status = 200): Promise<Json> {
  const answer = await desk.browser.send(method as 'POST', url, body, { headers: { 'x-factory-company': companyA, 'idempotency-key': `answers-${++keys}-${newId()}` } })
  expect(answer.status, `${method} ${url} ${JSON.stringify(answer.body)}`).toBe(status)
  return answer.body as Json
}

const YEARS_AGO = new Date(Date.now() - 11 * 365.25 * 86_400_000).toISOString()
const YESTERDAY = new Date(Date.now() - 86_400_000).toISOString()
const HASH = 'a'.repeat(64)
const BROWSER = 'Made-up browser 1.0'
const NAME = 'Vera Prova'
const id: Record<string, string> = {}

beforeAll(async () => {
  h = await startHarness('kept_answers')
  await seedCore({ db: h.database, namespace: NS })
  await seedSalesIntake({ db: h.database, namespace: NS })
  await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => applySystemRoleChanges(client, await systemRoleChanges(client), { now: h.clock.now(), actorId: newId() }))
  const tenant: TestTenant = { id: T, slug: NS, companies: [{ id: companyA, code: 'A' }, { id: companyB, code: 'B' }] }
  const user = await addUser(h, tenant, { email: 'privacy.desk.answers@example.com' })
  await addRole(h, tenant, user.id, 'admin')
  const browser = new Browser(h.app)
  const answer = await browser.signIn(tenant.slug, user.email, user.password)
  if (answer.body.status !== 'signed_in') throw new Error(`sign-in: ${answer.status} ${JSON.stringify(answer.body)}`)
  desk = { browser, secret: await enrolTotp(h, browser) }

  const partyId = seedUuid(NS, 'party:P1')
  const at = { createdAt: YEARS_AGO, updatedAt: YEARS_AGO }
  for (const [who, name, email] of [['vera', NAME, 'vera.prova@example.com'], ['colleague', 'Ugo Collega', 'ugo.collega@example.com']] as const) {
    id[`${who}Contact`] = await row('PartyContact', { partyId, name, email, ...at })
    // Their portal access has ended.
    id[`${who}User`] = await row('User', { partyId, audience: 'PARTNER', email, displayName: name, status: 'DEACTIVATED', ...at })
    id[`${who}Link`] = await row('OneOffLink', { companyId: companyA, partyId, purpose: 'APPROVAL', recordType: 'ApprovalRequest', recordId: newId(), tokenHash: newId().replaceAll('-', '').padEnd(64, '0'), email, contactId: id[`${who}Contact`], expiresAt: YESTERDAY, maxUses: 5, uses: 1, createdById: user.id, ...at })
  }
  const asked = { companyId: companyA, partyId, recordType: 'Style', recordId: newId(), kind: 'SAMPLE', question: 'Made-up: is this blue right?', dueAt: YESTERDAY, version: 2, ...at }
  const signed = (typedName: string, answeredAt: string) => ({ status: 'APPROVED_WITH_CHANGES', answer: 'Made-up: a little darker.', typedName, answeredAt, answerRequestId: newId(), answerIpHash: HASH, answerUserAgent: BROWSER })
  id.old = await row('ApprovalRequest', { ...asked, ...signed(NAME, YEARS_AGO), answeredByUserId: id.veraUser })
  // The office wrote this one down for the customer (OWN_WORD, with its reason): its proof is the office person's, and as old.
  id.oldWritten = await row('ApprovalRequest', { ...asked, kind: 'PROOF', ...signed(NAME, YEARS_AGO), decidedForPartyById: user.id, decidedForPartyReason: 'Made-up: they said it on the phone.', createdById: id.colleagueUser })
  id.young = await row('ApprovalRequest', { ...asked, ...signed(NAME, YESTERDAY), answeredByUserId: id.veraUser })
  id.byLink = await row('ApprovalRequest', { ...asked, ...signed(NAME, YESTERDAY), answeredViaLinkId: id.veraLink })
  id.theirs = await row('ApprovalRequest', { ...asked, ...signed('Ugo Collega', YESTERDAY), answeredByUserId: id.colleagueUser })
  id.open = await row('ApprovalRequest', { ...asked, status: 'OPEN', version: 1 })
  const did = (link: string, when: string, more: object = {}) => ({ partyId, linkId: id[link], action: 'APPROVED', emailCheck: 'MATCHED', ipHash: HASH, userAgent: BROWSER, at: when, requestId: newId(), ...more })
  id.usedLongAgo = await row('LinkEvidence', did('veraLink', YEARS_AGO, { typedName: NAME }))
  id.usedNow = await row('LinkEvidence', did('veraLink', YESTERDAY, { typedName: NAME }))
  id.theyUsed = await row('LinkEvidence', did('colleagueLink', YESTERDAY, { typedName: 'Ugo Collega' }))
  const waited = { companyId: companyA, partyId, requestId: id.open, requestVersion: 1, finalAt: new Date(Date.parse(YESTERDAY) + 10_000).toISOString(), createdAt: YESTERDAY, updatedAt: YESTERDAY, version: 2, endedAt: new Date(Date.parse(YESTERDAY) + 4_000).toISOString() }
  // An ended one is empty (the portal's own rule); one waits this second.
  id.takenBack = await row('ApprovalAnswerHold', { ...waited, decision: 'REFUSED', heldById: id.veraUser, signedAs: ERASED_NAME, state: 'TAKEN_BACK', endedById: id.veraUser })
  id.given = await row('ApprovalAnswerHold', { ...waited, decision: 'APPROVED', heldById: id.veraUser, signedAs: ERASED_NAME, state: 'GIVEN' })
  id.waits = await row('ApprovalAnswerHold', { ...waited, version: 1, endedAt: null, decision: 'REFUSED', answer: 'Made-up: too dark.', heldById: id.veraUser, signedAs: NAME, ipHash: HASH, userAgent: BROWSER, state: 'WAITING' })
  id.theyTookBack = await row('ApprovalAnswerHold', { ...waited, decision: 'APPROVED', heldById: id.colleagueUser, signedAs: ERASED_NAME, state: 'TAKEN_BACK', endedById: id.colleagueUser })
}, 600_000)
afterAll(async () => {
  await h?.close()
}, 60_000)

describe('the keeping rule', () => {
  for (const { recordType, columns, old, beside, young, refused } of [
    { recordType: 'ApprovalRequest', columns: ['answerIpHash', 'answerUserAgent'], old: 'old', beside: ['oldWritten'], young: 'young', refused: /it never changes again/ },
    { recordType: 'LinkEvidence', columns: ['ipHash', 'userAgent'], old: 'usedLongAgo', beside: [], young: 'usedNow', refused: /append-only: UPDATE on "LinkEvidence" is refused/ },
  ] as const) {
    it(`${recordType}: only reports until it is switched on; then the address and the browser of the old one go, and nothing else`, async () => {
      const months = SUGGESTED_KEEP_MONTHS[recordType]
      expect(months).toBe(120)
      const [oldBefore, youngBefore] = [await rowOf(recordType, id[old]!), await rowOf(recordType, id[young]!)]
      const besideBefore = await Promise.all(beside.map((one) => rowOf(recordType, id[one]!)))
      const due = 1 + beside.length
      const empty = Object.fromEntries(columns.map((column) => [column, null]))
      let rule = (await ok('POST', '/privacy/retention/rules', { companyId: companyA, recordType, keepMonths: months, thenAction: 'ANONYMISE', legalReason: 'c.c. art. 2220: 10 years (made up).' }, 201)).rule
      expect(rule).toMatchObject({ applyOn: false, known: true, holdsAll: null })
      const report = await ok('POST', `/privacy/retention/rules/${rule.id}/sweep`, undefined, 201)
      expect(report.sweep).toMatchObject({ mode: 'REPORT', status: 'DONE', due, applied: 0 })
      expect(await rowOf(recordType, id[old]!)).toEqual(oldBefore)
      // By hand nothing goes, whoever does it, however old it is; nor through the door outside a sweep.
      const set = columns.map((column) => `"${column}" = NULL`).join(', ')
      await expect(admin(`UPDATE "${recordType}" SET ${set} WHERE id = $1`, [id[old]])).rejects.toThrow(refused)
      const office = { audience: 'office', tenantId: T, actorId: newId() } as const
      if (recordType === 'LinkEvidence') await expect(h.database.withScope(office, (client) => client.$queryRaw`SELECT "factory_link_proof_emptied"(${[id[old]!]}::uuid[])`)).rejects.toThrow(refused)

      await stepUp(h, desk.browser, desk.secret)
      rule = (await ok('POST', `/privacy/retention/rules/${rule.id}/apply`, { version: report.rule.version, on: true })).rule
      const applied = await ok('POST', `/privacy/retention/rules/${rule.id}/sweep`, undefined, 201)
      expect(applied.sweep).toMatchObject({ mode: 'APPLY', status: 'DONE', due, applied: due, held: 0 })
      expect(await rowOf(recordType, id[old]!)).toEqual({ ...oldBefore, ...empty })
      for (const [index, one] of beside.entries()) expect(await rowOf(recordType, id[one]!)).toEqual({ ...besideBefore[index], ...empty })
      expect(await rowOf(recordType, id[young]!)).toEqual(youngBefore)
      // The next night finds nothing.
      await runRetentionSweeps({ database: h.database, log: quiet })
      expect(await rowOf(recordType, id[old]!)).toEqual({ ...oldBefore, ...empty })
      // A sweep that runs lets no other column go, and none before its time.
      const sweeping = async (sql: string, values: unknown[]) => {
        await admin('BEGIN')
        try {
          await admin(`INSERT INTO "RetentionSweep" SELECT (jsonb_populate_record(s, jsonb_build_object('id', $2::text, 'status', 'RUNNING', 'startedAt', now(), 'finishedAt', NULL, 'dueCount', 0, 'appliedCount', 0, 'heldCount', 0))).* FROM "RetentionSweep" s WHERE s."ruleId" = $1 AND s.mode = 'APPLY' ORDER BY s."startedAt" DESC LIMIT 1`, [rule.id, newId()])
          await admin(sql, values)
        } finally {
          await admin('ROLLBACK')
        }
      }
      await expect(sweeping(`UPDATE "${recordType}" SET ${set} WHERE id = $1`, [id[young]])).rejects.toThrow(refused)
      await expect(sweeping(`UPDATE "${recordType}" SET "typedName" = '—' WHERE id = $1`, [id[old]])).rejects.toThrow(refused)
    })
  }

  it('the law keeps such a proof for ten years: no rule is shorter, not by the page and not by hand', async () => {
    for (const recordType of ['ApprovalRequest', 'LinkEvidence'] as const) {
      const body = { companyId: companyB, recordType, keepMonths: LEAST_KEEP_MONTHS[recordType] - 1, thenAction: 'ANONYMISE', legalReason: 'Made-up: sooner.' }
      const refused = await ok('POST', '/privacy/retention/rules', body, 400)
      expect(JSON.stringify(refused)).toContain('The law keeps such a proof for ten years. Ask your adviser before it is shorter.')
      const { rule } = await ok('POST', '/privacy/retention/rules', { ...body, keepMonths: LEAST_KEEP_MONTHS[recordType] }, 201)
      await stepUp(h, desk.browser, desk.secret)
      expect(JSON.stringify(await ok('PATCH', `/privacy/retention/rules/${rule.id}`, { version: rule.version, keepMonths: 1 }, 400))).toContain('ten years')
      await expect(admin(`UPDATE "RetentionRule" SET "keepMonths" = 119 WHERE id = $1`, [rule.id])).rejects.toThrow(/keeps the proof of an answer 120 months or more \(not 119\)/)
      await admin(`UPDATE "RetentionRule" SET "keepMonths" = 240 WHERE id = $1`, [rule.id])
      await ok('POST', `/privacy/retention/rules/${rule.id}/active`, { version: rule.version, active: false })
    }
  })

  it('a night in which a rule is refused says so: it is counted as failed, not as swept', async () => {
    const before = await runRetentionSweeps({ database: h.database, log: quiet })
    expect(before).toMatchObject({ failed: 0 })
    id.oldAgain = await row('ApprovalRequest', { ...(await rowOf('ApprovalRequest', id.theirs!)), id: newId(), answeredAt: YEARS_AGO })
    await admin(`CREATE FUNCTION made_up_refusal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'made up: refused' USING ERRCODE = 'check_violation'; END $$`)
    await admin(`CREATE TRIGGER "ApprovalRequest_made_up" BEFORE UPDATE ON "ApprovalRequest" FOR EACH ROW EXECUTE FUNCTION made_up_refusal()`)
    const said: unknown[] = []
    try {
      expect(await runRetentionSweeps({ database: h.database, log: { ...quiet, error: (...words: unknown[]) => void said.push(words) } })).toEqual({ swept: before.swept - 1, failed: 1 })
    } finally {
      await admin('DROP TRIGGER "ApprovalRequest_made_up" ON "ApprovalRequest"')
      await admin('DROP FUNCTION made_up_refusal()')
    }
    expect(said).toHaveLength(1)
    expect(await runRetentionSweeps({ database: h.database, log: quiet })).toEqual({ swept: before.swept, failed: 0 })
    expect(await rowOf('ApprovalRequest', id.oldAgain)).toMatchObject({ answerIpHash: null, answerUserAgent: null, typedName: 'Ugo Collega' })
  })

  it("the portal's role neither reads the proof nor empties it", async () => {
    const partner = { audience: 'partner', tenantId: T, actorId: id.veraUser!, partyId: seedUuid(NS, 'party:P1') } as const
    await expect(h.database.withScope(partner, (client) => client.approvalRequest.findFirst({ where: { id: id.young! }, select: { answerIpHash: true } }))).rejects.toThrow(/permission denied/)
    await expect(h.database.withScope(partner, (client) => client.$queryRaw`SELECT "factory_link_proof_emptied"(${[id.usedNow!]}::uuid[])`)).rejects.toThrow(/permission denied/)
    expect(await h.database.withScope(partner, (client) => client.approvalRequest.findFirst({ where: { id: id.young! }, select: { typedName: true } }))).toEqual({ typedName: NAME })
  })
})

describe('the person', () => {
  it('reads in their data package what they signed, what they could take back and what they did with their links; nothing of a colleague', async () => {
    const sections = await h.database.withScope({ audience: 'office', tenantId: T, actorId: newId() }, async (client) => {
      const found = await signedAnswers.collect(client, (await personFacts(client, 'CONTACT', 'PartyContact', id.veraContact!))!)
      return Object.fromEntries(found.sections.map((section) => [section.key, section.rows as Json[]]))
    })
    expect(sections.answersSigned!.map((entry) => entry.id).sort()).toEqual([id.old, id.young, id.byLink].sort())
    expect(sections.answersSigned!.find((entry) => entry.id === id.young)).toMatchObject({ typedName: NAME, answer: 'Made-up: a little darker.', addressHash: HASH, browser: BROWSER })
    expect(sections.answersThatWaited!.map((entry) => entry.id).sort()).toEqual([id.takenBack, id.given, id.waits].sort())
    expect(sections.answersThatWaited!.find((entry) => entry.id === id.waits)).toMatchObject({ signedAs: NAME, answer: 'Made-up: too dark.', addressHash: HASH, browser: BROWSER })
    expect(sections.linksUsed!.map((entry) => entry.id).sort()).toEqual([id.usedLongAgo, id.usedNow].sort())
    expect(sections.linksUsed!.find((entry) => entry.id === id.usedNow)).toMatchObject({ action: 'APPROVED', link: 'APPROVAL', typedName: NAME, browser: BROWSER })
    expect(JSON.stringify(sections)).not.toContain('Ugo')
  })

  it('is erased: the answers that stand and the proof of the links stay, with why; an answer that waited has nothing left to erase', async () => {
    const before = { young: await rowOf('ApprovalRequest', id.young!), used: await rowOf('LinkEvidence', id.usedNow!), waits: await rowOf('ApprovalAnswerHold', id.waits!), takenBack: await rowOf('ApprovalAnswerHold', id.takenBack!) }
    let request = (await ok('POST', '/privacy/requests', { companyId: companyA, personKind: 'CONTACT', personRecordId: id.veraContact, kind: 'ERASURE' }, 201)).request
    request = (await ok('POST', `/privacy/requests/${request.id}/identity`, { version: request.version, how: 'Called back on the number we hold (made up).' })).request
    const preview = await ok('GET', `/privacy/requests/${request.id}/erasure`)
    expect(preview.blocked).toBeNull()
    const why = { code: 'ANSWER_PROOF', words: KEPT_WHY_WORDS.ANSWER_PROOF }
    expect(preview.kept).toContainEqual(expect.objectContaining({ recordType: 'ApprovalAnswerHold', count: 1, why }))
    expect(JSON.stringify(preview.anonymised)).not.toContain('ApprovalAnswerHold')
    expect(preview.kept).toContainEqual(expect.objectContaining({ recordType: 'ApprovalRequest', count: 3, why }))
    expect(preview.kept).toContainEqual(expect.objectContaining({ recordType: 'LinkEvidence', count: 2, why }))
    await stepUp(h, desk.browser, desk.secret)
    await ok('POST', `/privacy/requests/${request.id}/erase`, { version: request.version, reason: 'Asked by letter (made up).', confirmName: NAME })
    expect(await rowOf('ApprovalRequest', id.young!)).toEqual(before.young)
    expect(await rowOf('LinkEvidence', id.usedNow!)).toEqual(before.used)
    expect(await rowOf('ApprovalAnswerHold', id.waits!)).toEqual(before.waits)
    expect(await rowOf('ApprovalAnswerHold', id.takenBack!)).toEqual(before.takenBack)
    expect(JSON.stringify(before.takenBack)).not.toMatch(new RegExp(`${NAME}|${HASH}|${BROWSER}`))
    expect(await admin(`SELECT "recordType", method::text AS method, "keptWhy" FROM "ErasureRecord" WHERE "dataRequestId" = $1 AND "recordId" = $2`, [request.id, id.young])).toEqual([{ recordType: 'ApprovalRequest', method: 'KEPT', keptWhy: KEPT_WHY_WORDS.ANSWER_PROOF }])
  })
})
