import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '../auth/permissions/catalogue'
import { PARTNER_ROLE_TEMPLATES, templateOf } from '../auth/roles/templates'
import { EVENT_CATALOGUE } from '../events/catalogue'
import { linkPermissions } from '../links/purposes'
import { APPROVAL_KINDS, APPROVAL_RECORD_TYPES, COUNTER_OFFER_RECORD, KIND_RULES, kindsFor, REPROMISE_RECORD, SAMPLE_ROUND_RECORD, SAMPLE_SWATCH_RECORD, type ApprovalKind } from './kinds'
import { APPROVAL_MAIL_TEMPLATES, officeApprovalsMail, receiptMail, requestMail } from './mail'
import { PARTNERS_APPROVALS_PERMISSIONS, PORTAL_APPROVALS_PERMISSIONS } from './permissions'
import { answeredLate, answerHeld, priceFactsPart, approvalLinkExpiresAt, REPLACES_WAITING, replacesWaitingCheck, answerProblems, approvalMailKey, askProblems, asksForDecision, decidedWords, dueAtFor, markupDraftProblems, readApprovalMailKey, withdrawProblem } from './rules'
// B-PR-24
import { grantProblem, OVERRIDE_TASK_KIND, overridePlan, REVERSE_EFFECTS, reverseVerdict, UNDO_REVERSE_WORDS, undoReverseRefusal, type ReverseFacts } from '../production-brand/override'
import { APPROVAL_TASK_KINDS } from '../approvals/rules'
import { decidedForPartyWords, decideForChecks, decideForPartyProblems, mayDecideForParty, mayReverse, NEVER_DECIDED_KINDS, OVERRIDE_LIMITS, OWN_WORD, OWN_WORD_KINDS, reversalLines, reversedWords, TAKE_BACK_REASONS, reverseProblems } from './rules' // owr-ov-a39a48: + decideForChecks, NEVER_DECIDED_KINDS, OWN_WORD
// B-PR-30a / B-PR-30b
import { decidedForPartyPageWords, decideForRefusal, OVERRIDE_REFUSALS, reverseRefusal, answeredWords, withReversalWords } from './rules'
import { ANSWER_NOT_ON_RECORD_WORDS, overrideChanges, overrideGrantProblem, overrideOrderOf } from '../production-brand/override'
// owb-b8
import type { Actor } from '../core/permissions'
import type { EventEnvelope } from '../events/envelope'
import { liveMessageFor, liveViewFor } from '../events/live'

const NOW = new Date('2026-11-07T09:00:00.000Z')
const DAY = 86_400_000
const KEY = Buffer.alloc(32, 7)
const IDS = { tenant: '00000000-0000-4000-8000-000000000001', user: '00000000-0000-4000-8000-000000000002', note: '00000000-0000-4000-8000-000000000003' }

describe('approval requests to partners (B-W2b-184)', () => {
  it('ask each kind on its own records, with a revised order\'s grain and task, and approve-with-changes only where the kind allows', () => {
    // B-PR-24: + FABRIC, TRIM, REPROMISE, COUNTER_OFFER.
    expect(APPROVAL_KINDS).toHaveLength(13)
    expect(kindsFor('NcrConcession')).toEqual(['CONCESSION'])
    expect(kindsFor('SalesOrderAmendment')).toEqual(['REVISED_ORDER'])
    expect(kindsFor('SalesOrderLine')).toEqual(['PROOF'])
    expect(kindsFor('RiskAssessmentVersion')).toEqual(['SIGNATURE'])
    expect(kindsFor('Style')).toEqual(['SAMPLE', 'COLOUR', 'LEATHER', 'ARTWORK', 'FABRIC', 'TRIM'])
    // owr-s1-r5-1: a Draft or Sent order's design (its PortalOrderRequest) is asked before Confirm — an artwork only.
    expect(kindsFor('PortalOrderRequest')).toEqual(['ARTWORK', 'ORDER_PRICE'])
    expect(askProblems({ kind: 'SAMPLE', recordType: 'PortalOrderRequest', question: 'Approve the sample.', dueAt: dueAtFor('SAMPLE', null, NOW), fileCount: 1 }, NOW).map((issue) => issue.path)).toEqual(['body/recordType'])
    expect(askProblems({ kind: 'ARTWORK', recordType: 'PortalOrderRequest', question: 'Approve the design.', dueAt: dueAtFor('ARTWORK', null, NOW), fileCount: 1 }, NOW)).toEqual([])
    expect(APPROVAL_RECORD_TYPES).not.toContain('PayrollExport')
    expect(KIND_RULES.REVISED_ORDER).toMatchObject({ task: 'RECONFIRM_ORDER', price: true, withChanges: false })
    expect(APPROVAL_KINDS.filter((kind) => KIND_RULES[kind].price)).toEqual(['REVISED_ORDER', 'ORDER_PRICE'])
    expect(APPROVAL_KINDS.filter((kind) => !KIND_RULES[kind].withChanges)).toEqual(['REVISED_ORDER', 'SIGNATURE', 'REPROMISE', 'COUNTER_OFFER', 'ORDER_PRICE'])
    // The APPROVAL link carries the price grain for a revised order of the party's own (links/purposes, B-W2b-184).
    expect(linkPermissions('APPROVAL')).toEqual(['files.read', 'links.approve', 'links.open', 'links.refuse', 'money.price'])
  })

  it('refuse an ask in words: the record type, the question, the due time, the files a sample needs', () => {
    const ok = { kind: 'SAMPLE' as const, recordType: 'Style', question: 'Approve the stitching of the sample.', dueAt: dueAtFor('SAMPLE', null, NOW), fileCount: 1 }
    expect(askProblems(ok, NOW)).toEqual([])
    expect(dueAtFor('SAMPLE', null, NOW).getTime() - NOW.getTime()).toBe(7 * DAY)
    expect(askProblems({ ...ok, recordType: 'NcrConcession' }, NOW).map((issue) => issue.path)).toEqual(['body/recordType'])
    expect(askProblems({ ...ok, question: '  ' }, NOW).map((issue) => issue.path)).toEqual(['body/question'])
    expect(askProblems({ ...ok, dueAt: new Date(NOW.getTime() + 10 * 60_000) }, NOW).map((issue) => issue.path)).toEqual(['body/dueAt'])
    expect(askProblems({ ...ok, dueAt: new Date(NOW.getTime() + 61 * DAY) }, NOW).map((issue) => issue.path)).toEqual(['body/dueAt'])
    expect(askProblems({ ...ok, fileCount: 0 }, NOW)[0]?.message).toMatch(/at least one/)
    expect(askProblems({ ...ok, kind: 'REVISED_ORDER', recordType: 'SalesOrderAmendment', fileCount: 0 }, NOW)).toEqual([])
  })

  it('take an answer signed with a typed name, words for a change or a refusal, and no "with changes" on a revised order', () => {
    expect(answerProblems({ kind: 'SAMPLE', decision: 'APPROVED', answer: null, typedName: 'Anna Rossi' })).toEqual([])
    expect(answerProblems({ kind: 'SAMPLE', decision: 'APPROVED_WITH_CHANGES', answer: '', typedName: 'Anna Rossi' }).map((issue) => issue.path)).toEqual(['body/answer'])
    expect(answerProblems({ kind: 'PROOF', decision: 'REFUSED', answer: ' ', typedName: 'Anna Rossi' })[0]?.message).toBe('Say why you refuse.')
    expect(answerProblems({ kind: 'REVISED_ORDER', decision: 'APPROVED_WITH_CHANGES', answer: 'one more', typedName: 'Anna Rossi' }).map((issue) => issue.path)).toEqual(['body/decision'])
    expect(answerProblems({ kind: 'SIGNATURE', decision: 'APPROVED', answer: null, typedName: 'A' }).map((issue) => issue.path)).toEqual(['body/typedName'])
  })

  it('owr-ov-a7 (BLOCKS A50): answer an OPEN request, also after its due day (marked late); withdraw only an open one; an expired one stays closed', () => {
    const open = { status: 'OPEN' as const, dueAt: new Date(NOW.getTime() + DAY), answeredAt: null, withdrawnAt: null }
    expect(answerHeld(open)).toBeNull()
    expect(answerHeld({ ...open, dueAt: new Date(NOW.getTime() - DAY) })).toBeNull()
    expect(answerHeld({ ...open, status: 'EXPIRED' })).toMatch(/passed/)
    expect(answerHeld({ ...open, status: 'APPROVED', answeredAt: NOW }, 'it')).toBe('Questa richiesta ha già una risposta.')
    expect(answerHeld({ ...open, status: 'WITHDRAWN', withdrawnAt: NOW })).toMatch(/withdrawn/)
    expect(withdrawProblem('OPEN')).toBeNull()
    expect(withdrawProblem('APPROVED_WITH_CHANGES')).toMatch(/approved with changes/)
    expect(answeredLate({ dueAt: NOW, answeredAt: new Date(NOW.getTime() + 1) })).toBe(true)
    expect(answeredLate({ dueAt: NOW, answeredAt: NOW })).toBe(false)
    expect(answeredLate({ dueAt: NOW, answeredAt: null })).toBe(false)
    // The link outlives the due day: the APPROVAL link's longest life (60 days), past every kind's longest due (60 days).
    expect(approvalLinkExpiresAt(NOW).getTime() - NOW.getTime()).toBe(60 * DAY)
  })

  it('owr-ov-a7 (BLOCKS A47): another request while one waits is a warning passed with a reason', () => {
    expect(replacesWaitingCheck('ARTWORK', 1)).toEqual({ code: REPLACES_WAITING, words: expect.stringMatching(/waits on this record already: sending this one withdraws it\./), said: { en: 'An open artwork request waits on this record already: sending this one withdraws it.', it: 'Qui aspetta già una richiesta aperta (grafica): se mandi questa, quella si ritira.' }, overridable: true })
    expect(replacesWaitingCheck('ARTWORK', 2).words).toMatch(/^2 open .* withdraws them\.$/)
  })

  it('check a photo markup: marks in 0..1, a page on a PDF only, never on another kind of file', () => {
    const arrow = { kind: 'arrow', from: { x: 0.1, y: 0.1 }, to: { x: 0.5, y: 0.5 } }
    expect(markupDraftProblems({ fileId: IDS.note, page: null, shapes: [arrow], note: 'here' }, 'picture')).toEqual([])
    expect(markupDraftProblems({ fileId: IDS.note, page: null, shapes: [arrow], note: null }, 'pdf').map((issue) => issue.path)).toEqual(['body/markup/page'])
    expect(markupDraftProblems({ fileId: IDS.note, page: 1, shapes: [{ kind: 'arrow', from: { x: 2, y: 0 }, to: { x: 0, y: 0 } }], note: null }, 'pdf').map((issue) => issue.path)).toEqual(['body/markup/shapes/0'])
    expect(markupDraftProblems({ fileId: IDS.note, page: null, shapes: [arrow], note: null }, null).map((issue) => issue.path)).toEqual(['body/markup/fileId'])
  })

  it('say what was decided and what comes next, in the reader\'s language', () => {
    const at = new Date('2026-11-03T09:42:00.000Z')
    expect(decidedWords('PROOF', 'APPROVED', 'Anna Rossi', at, 'en', 'Europe/Rome')).toBe('Approved — signed by Anna Rossi at 10:42 on 3 Nov. We can go ahead with cutting.')
    expect(decidedWords('REVISED_ORDER', 'REFUSED', 'Anna Rossi', at, 'it', 'Europe/Rome')).toMatch(/^Rifiutato — firmato da Anna Rossi alle 10:42/)
    expect(decidedWords('SAMPLE', 'OPEN', null, null, 'en', 'Europe/Rome')).toBe('Waiting for the answer')
  })

  it('write the mails without money: the request with its link, the receipt with the answer, the office list of links', () => {
    const request = requestMail('it', { timeZone: 'Europe/Rome', companyName: 'Seed A', kind: 'PROOF', label: 'SO-1 · line 1', question: 'Controllate la grafica.', dueAt: new Date(NOW.getTime() + 5 * DAY) }, 'https://app.example/l#token=x')
    expect(request.subject).toBe('Approvate: bozza del design, SO-1 · line 1')
    expect(request.body).toContain('https://app.example/l#token=x')
    // The customer's own order: a name in the subject, inside a sentence with a small letter.
    const own = { timeZone: 'Europe/Rome', companyName: 'Seed A', kind: 'PROOF' as const, question: '?', dueAt: NOW }
    const it_ = requestMail('it', { ...own, label: 'Il vostro ordine 15' }, 'https://app.example/l')
    expect(it_.subject).toBe('Approvate: bozza del design, ordine 15')
    expect(it_.body).toContain('vi chiede di approvare: bozza del design, il vostro ordine 15.')
    expect(requestMail('en', { ...own, label: 'Your order 15' }, 'https://app.example/l').body).toContain(', your order 15.')
    const receipt = receiptMail('en', { timeZone: 'Europe/Rome', companyName: 'Seed A', kind: 'SAMPLE', label: 'AX-100', status: 'APPROVED_WITH_CHANGES', typedName: 'Anna Rossi', answeredAt: NOW, answer: 'Darker thread.' })
    expect(receipt.body).toContain('Your words: Darker thread.')
    expect(officeApprovalsMail('en', [{ label: 'Q-1', url: 'https://x/1' }], 0).subject).toBe('Waits for your yes: Q-1')
    expect(officeApprovalsMail('it', [{ label: 'Q-1', url: 'https://x/1' }], 3).body).toContain("altre 3 nell'app")
    expect(Object.values(APPROVAL_MAIL_TEMPLATES)).toEqual(['approvals.request', 'approvals.receipt', 'approvals.office'])
  })

  it('PLT-089: a mailed key opens one notification of one person, and nothing once changed', () => {
    const key = approvalMailKey(KEY, IDS.tenant, IDS.user, IDS.note)
    expect(readApprovalMailKey(KEY, key)).toEqual({ tenantId: IDS.tenant, userId: IDS.user, notificationId: IDS.note })
    expect(readApprovalMailKey(Buffer.alloc(32, 8), key)).toBeNull()
    expect(readApprovalMailKey(KEY, key.replace(IDS.user, IDS.note))).toBeNull()
    expect(readApprovalMailKey(KEY, 42)).toBeNull()
    expect(asksForDecision('notifications.approval.quote_requested')).toBe(true)
    expect(asksForDecision('notifications.approval.nudged')).toBe(true)
    expect(asksForDecision('notifications.approval.quote_decided')).toBe(false)
    expect(asksForDecision('notifications.mentioned')).toBe(false)
  })

  it('declare the permissions where they belong: the office\'s asks to the asking roles, the partner\'s page to partner roles only', () => {
    for (const name of PARTNERS_APPROVALS_PERMISSIONS) expect(FACTORY_PERMISSIONS.get(name)?.partner, name).toBeUndefined()
    for (const name of PORTAL_APPROVALS_PERMISSIONS) expect(FACTORY_PERMISSIONS.get(name)?.partner, name).toBe(true)
    for (const key of ['admin', 'sales', 'buyer', 'quality_inspector', 'safety_officer']) expect(templateOf(key)?.permissions, key).toEqual(expect.arrayContaining(['partners.approvals.view', 'partners.approvals.ask']))
    expect(templateOf('production_manager')?.permissions).toContain('partners.approvals.view')
    expect(templateOf('production_manager')?.permissions).not.toContain('partners.approvals.ask')
    const readers = PARTNER_ROLE_TEMPLATES.filter((template) => template.permissions.includes('portal.approvals.view')).map((template) => template.key)
    expect(readers).toEqual(expect.arrayContaining(['customer-buyer', 'customer-designer', 'supplier-quality', 'subcontractor-jobs']))
    expect(readers).not.toContain('customer-finance')
    for (const type of ['approval_request.asked', 'approval_request.answered', 'approval_request.withdrawn', 'approval_request.expired']) expect(EVENT_CATALOGUE.get(type, 1)?.type, type).toBe(type)
  })
})

// ---- B-PR-24 (production plan §3 "Brand alone", "Full control", "No silent decisions"; 08-backend §4.3, §4.4, §4.6) ------------
describe('B-PR-24: the new kinds, deciding for a customer and putting its answer back', () => {
  const ASKER = '00000000-0000-4000-8000-0000000000a1'
  const OTHER = '00000000-0000-4000-8000-0000000000a2'
  const decided = { decision: 'APPROVED' as const, answer: null, typedName: 'Otto Office', reason: 'The customer said yes on the phone.' }

  it('FABRIC and TRIM are asked like a colour (a swatch or the thread records, with photos); a new date on the order; a counter on the request', () => {
    expect(APPROVAL_KINDS.slice(8, 12)).toEqual(['FABRIC', 'TRIM', 'REPROMISE', 'COUNTER_OFFER'])
    for (const kind of ['FABRIC', 'TRIM'] as const) {
      expect(KIND_RULES[kind]).toMatchObject({ task: 'APPROVE', withChanges: true, price: false, needsFiles: true, dueDays: KIND_RULES.COLOUR.dueDays })
      expect(KIND_RULES[kind].recordTypes).toEqual(KIND_RULES.COLOUR.recordTypes)
    }
    expect(kindsFor(SAMPLE_SWATCH_RECORD)).toEqual(['COLOUR', 'LEATHER', 'FABRIC', 'TRIM'])
    expect(KIND_RULES.REPROMISE).toMatchObject({ recordTypes: [REPROMISE_RECORD], withChanges: false, price: false, needsFiles: false })
    expect(KIND_RULES.COUNTER_OFFER).toMatchObject({ recordTypes: [COUNTER_OFFER_RECORD], withChanges: false, needsFiles: false })
    // A counter with a fee is priced per request (sales/change-requests/counter), never by its kind: the kind shows no money.
    expect(KIND_RULES.COUNTER_OFFER.price).toBe(false)
    expect(APPROVAL_RECORD_TYPES).toEqual(expect.arrayContaining(['SalesOrder', 'OrderChangeRequest']))
    // Italian and English for each, as the portal and the link name them.
    expect(KIND_RULES.FABRIC.name).toEqual({ it: 'Tessuto', en: 'Fabric' })
    expect(KIND_RULES.TRIM.name).toEqual({ it: 'Accessorio', en: 'Trim' })
    expect(KIND_RULES.REPROMISE.name).toEqual({ it: 'Nuova data', en: 'New date' })
    expect(KIND_RULES.COUNTER_OFFER.name).toEqual({ it: 'Controproposta', en: 'Counter-offer' })
    // A new date or a counter is accepted or refused (with words): never "with changes".
    expect(answerProblems({ kind: 'REPROMISE', decision: 'APPROVED_WITH_CHANGES', answer: 'later', typedName: 'Anna Rossi' }).map((issue) => issue.path)).toEqual(['body/decision'])
    expect(answerProblems({ kind: 'COUNTER_OFFER', decision: 'REFUSED', answer: '', typedName: 'Anna Rossi' }).map((issue) => issue.path)).toEqual(['body/answer'])
    expect(askProblems({ kind: 'COUNTER_OFFER', recordType: 'OrderChangeRequest', question: 'Our counter-offer.', dueAt: dueAtFor('COUNTER_OFFER', null, NOW), fileCount: 0 }, NOW)).toEqual([])
  })

  it('a taking back can be undone only of the design of an order, by one person where one decides, and while nobody asked the customer anew', () => {
    const at = new Date('2026-12-01T09:00:00Z')
    const facts = { kind: 'ARTWORK', recordType: 'SalesOrder', reversedAt: at, twoPeople: false, askedSince: false } as const
    for (const recordType of ['SalesOrder', 'SalesOrderLine', 'PortalOrderRequest']) expect(undoReverseRefusal({ ...facts, recordType })).toBeNull()
    expect(undoReverseRefusal({ ...facts, reversedAt: null })).toBe('NOT_REVERSED')
    expect(undoReverseRefusal({ ...facts, twoPeople: true })).toBe('TWO_PEOPLE')
    expect(undoReverseRefusal({ ...facts, askedSince: true })).toBe('ASKED_SINCE')
    // What the taking back changed on another record does not come back.
    for (const [kind, recordType] of [['ARTWORK', 'Style'], ['SAMPLE', 'SampleRound'], ['REPROMISE', 'SalesOrder'], ['COLOUR', 'SampleSwatch']] as const) expect(undoReverseRefusal({ ...facts, kind, recordType }), kind).toBe('NO_UNDO')
    for (const words of Object.values(UNDO_REVERSE_WORDS)) expect(words.it).not.toBe(words.en)
  })
  it('wall (pure): a concession or a signature is never decided for a party; no own-word answer is put back (owr-ov-a39a48: a revised order or a proof past OWN_WORD)', () => {
    expect(OWN_WORD_KINDS).toEqual(['CONCESSION', 'REVISED_ORDER', 'SIGNATURE', 'PROOF', 'ORDER_PRICE'])
    expect(NEVER_DECIDED_KINDS).toEqual(['CONCESSION', 'SIGNATURE'])
    for (const kind of APPROVAL_KINDS) {
      const own = (OWN_WORD_KINDS as readonly ApprovalKind[]).includes(kind)
      const never = (NEVER_DECIDED_KINDS as readonly ApprovalKind[]).includes(kind)
      expect(mayDecideForParty(kind), kind).toBe(!never)
      expect(mayReverse(kind), kind).toBe(!own)
      // owr-ov-a39a48 (BLOCKS A48): the OWN_WORD warning on a revised order and a proof only (passed with a reason, the override kit).
      expect(decideForChecks(kind).map((check) => [check.code, check.overridable]), kind).toEqual(own && !never ? [[OWN_WORD, true]] : [])
      if (!own) continue
      if (never) expect(decideForPartyProblems({ kind, status: 'OPEN', askedById: ASKER }, decided, OTHER)[0]?.message, kind).toMatch(/own word: nobody decides it for them/)
      else expect(decideForPartyProblems({ kind, status: 'OPEN', askedById: ASKER }, decided, OTHER), kind).toEqual([])
      expect(reverseProblems({ kind, status: 'APPROVED', reversedAt: null }, 'A reason.')[0]?.message, kind).toMatch(/own word/)
      expect(reverseVerdict({ kind, recordType: KIND_RULES[kind].recordTypes[0]!, cut: null, passedGate: false, applied: false })).toMatchObject({ possible: false, code: 'OWN_WORD' })
    }
    expect(decideForChecks('PROOF')[0]!.words).toBe("A design proof is the customer's own word: record only the answer they gave you themselves (by mail, on a PDF), and say why.")
    expect(reverseProblems({ kind: 'PROOF', status: 'APPROVED', reversedAt: null }, 'A reason.')[0]?.message).toBe("A design proof is the customer's own word: nobody puts their answer back.")
    // A49 (four eyes) stays a refusal on an own-word kind too.
    expect(decideForRefusal({ kind: 'REVISED_ORDER', status: 'OPEN', askedById: ASKER }, ASKER)?.code).toBe('OWN_ASK')
  })

  it('decide for the party: an open request, never by the person who asked it, with why and a typed name', () => {
    expect(decideForPartyProblems({ kind: 'SAMPLE', status: 'OPEN', askedById: ASKER }, decided, OTHER)).toEqual([])
    expect(decideForPartyProblems({ kind: 'SAMPLE', status: 'OPEN', askedById: ASKER }, decided, ASKER)[0]?.message).toMatch(/someone else decides/)
    expect(decideForPartyProblems({ kind: 'SAMPLE', status: 'APPROVED', askedById: ASKER }, decided, OTHER)[0]?.message).toMatch(/answered already/)
    expect(decideForPartyProblems({ kind: 'SAMPLE', status: 'EXPIRED', askedById: ASKER }, decided, OTHER)[0]?.message).toMatch(/expired/)
    expect(decideForPartyProblems({ kind: 'FABRIC', status: 'OPEN', askedById: ASKER }, { ...decided, reason: '  ' }, OTHER).map((issue) => issue.path)).toEqual(['body/reason'])
    expect(decideForPartyProblems({ kind: 'FABRIC', status: 'OPEN', askedById: ASKER }, { ...decided, reason: 'x'.repeat(OVERRIDE_LIMITS.reason + 1) }, OTHER).map((issue) => issue.path)).toEqual(['body/reason'])
    expect(decideForPartyProblems({ kind: 'TRIM', status: 'OPEN', askedById: ASKER }, { ...decided, decision: 'REFUSED', typedName: 'O' }, OTHER).map((issue) => issue.path)).toEqual(['body/answer', 'body/typedName'])
    expect(decidedForPartyWords(' Matches the lab dip. ', 'en')).toBe('Decided by us for you: “Matches the lab dip.”')
    expect(decidedForPartyWords('Come il campione.', 'it')).toBe('Deciso da noi per voi: «Come il campione.»')
  })

  it('put an answer back: once, only an answered request, with why; the customer reads why, never who', () => {
    expect(reverseProblems({ kind: 'SAMPLE', status: 'APPROVED', reversedAt: null }, 'Wrong photos sent.')).toEqual([])
    expect(reverseProblems({ kind: 'SAMPLE', status: 'OPEN', reversedAt: null }, 'x')[0]?.message).toMatch(/no answer/)
    expect(reverseProblems({ kind: 'SAMPLE', status: 'REFUSED', reversedAt: NOW }, 'x')[0]?.message).toMatch(/already/)
    expect(reverseProblems({ kind: 'COLOUR', status: 'APPROVED_WITH_CHANGES', reversedAt: null }, '').map((issue) => issue.path)).toEqual(['body/reason'])
    expect(reversedWords('Wrong photos sent.', 'en')).toBe('Put back by us: “Wrong photos sent.”')
    expect(reversedWords('Foto sbagliate.', 'it')).toBe('Revocato da noi: «Foto sbagliate.»')
    // Our words first, what was typed last and in quotation marks: it may be in another language. A ready sentence stands in the reader's.
    expect(reversalLines(' Foto sbagliate ', 'The answer counts no more.', 'en')).toEqual(['Put back by us. The answer counts no more.', '“Foto sbagliate”'])
    for (const ready of Object.values(TAKE_BACK_REASONS)) expect([reversedWords(ready.en, 'it'), reversedWords(ready.it, 'en')]).toEqual([`Revocato da noi: «${ready.it}»`, `Put back by us: “${ready.en}”`])
  })

  it('a second person grants an override while the customer\'s switch is on (never the one who asked); the urgency never needs one', () => {
    expect(overridePlan('DECIDE_FOR', false)).toEqual({ outcome: 'AT_ONCE' })
    expect(overridePlan('DECIDE_FOR', true)).toMatchObject({ outcome: 'SECOND_PERSON', taskKind: 'BRAND_OVERRIDE' })
    expect(overridePlan('REVERSE', true)).toMatchObject({ outcome: 'SECOND_PERSON' })
    expect(overridePlan('URGENCY', true)).toEqual({ outcome: 'AT_ONCE' })
    expect(APPROVAL_TASK_KINDS).toContain(OVERRIDE_TASK_KIND)
    expect(grantProblem({ requestedById: ASKER }, ASKER)).toMatch(/second person/)
    expect(grantProblem({ requestedById: ASKER }, OTHER)).toBeNull()
  })

  it('a reversal puts the record back while it still can: never a PP or size set approval, or a material, after cutting; never a counter carried out', () => {
    const facts = (over: Partial<ReverseFacts>): ReverseFacts => ({ kind: 'SAMPLE', recordType: SAMPLE_ROUND_RECORD, sampleKind: 'PRE_PRODUCTION', cut: null, passedGate: true, applied: false, ...over })
    expect(reverseVerdict(facts({}))).toMatchObject({ possible: true, effects: ['ROUND_UNDER_REVIEW', 'GATE_WAITING'] })
    expect(reverseVerdict(facts({ cut: { day: '2026-10-12', leather: true } }))).toMatchObject({ possible: false, code: 'LEATHER_CUT', words: { en: 'The leather was cut on 12 Oct: the approval of this sample can no longer be put back.' } })
    expect(reverseVerdict(facts({ sampleKind: 'SIZE_SET', passedGate: false, cut: { day: '2026-10-12', leather: false } }))).toMatchObject({ possible: false, code: 'CUT' })
    // A top-of-production round gates nothing: put back even after cutting.
    expect(reverseVerdict(facts({ sampleKind: 'TOP_OF_PRODUCTION', passedGate: false, cut: { day: '2026-10-12', leather: false } }))).toMatchObject({ possible: true, effects: ['ROUND_UNDER_REVIEW'] })
    for (const kind of ['COLOUR', 'LEATHER', 'FABRIC', 'TRIM'] as const) {
      expect(reverseVerdict(facts({ kind, recordType: SAMPLE_SWATCH_RECORD, sampleKind: null, passedGate: false }))).toMatchObject({ possible: true, effects: ['SWATCH_UNDECIDED'] })
      expect(reverseVerdict(facts({ kind, recordType: SAMPLE_SWATCH_RECORD, sampleKind: null, passedGate: false, cut: { day: '2026-10-12', leather: false } }))).toMatchObject({ possible: false, code: 'CUT' })
    }
    expect(reverseVerdict(facts({ kind: 'REPROMISE', recordType: REPROMISE_RECORD, sampleKind: null, passedGate: false, cut: { day: '2026-10-12', leather: true } }))).toMatchObject({ possible: true, effects: ['ASK_AGAIN'] })
    expect(reverseVerdict(facts({ kind: 'COUNTER_OFFER', recordType: COUNTER_OFFER_RECORD, sampleKind: null, passedGate: false, applied: true }))).toMatchObject({ possible: false, code: 'APPLIED' })
    expect(reverseVerdict(facts({ kind: 'COUNTER_OFFER', recordType: COUNTER_OFFER_RECORD, sampleKind: null, passedGate: false, applied: false }))).toMatchObject({ possible: true, effects: ['MARK_ONLY'] })
    // The design of an order is asked again; a product's own artwork is only marked.
    for (const recordType of ['SalesOrder', 'PortalOrderRequest', 'SalesOrderLine']) expect(reverseVerdict(facts({ kind: 'ARTWORK', recordType, sampleKind: null, passedGate: false })), recordType).toMatchObject({ possible: true, effects: ['DESIGN_ASK_AGAIN'], words: { en: 'The answer counts no more: the design is asked again.' } })
    expect(reverseVerdict(facts({ kind: 'ARTWORK', recordType: 'Style', sampleKind: null, passedGate: false }))).toMatchObject({ possible: true, effects: ['MARK_ONLY'] })
    expect(REVERSE_EFFECTS).toHaveLength(6)
  })

  it('declares decided_for_party and reversed: ids, kinds and the decision only — never the reason, the typed name or a person', () => {
    const about = { requestId: IDS.note, kind: 'FABRIC', recordType: 'SampleSwatch', recordId: IDS.user, partyId: IDS.tenant }
    expect(() => EVENT_CATALOGUE.parse('approval_request.decided_for_party', 1, { ...about, decision: 'APPROVED' })).not.toThrow()
    expect(() => EVENT_CATALOGUE.parse('approval_request.reversed', 1, about)).not.toThrow()
    expect(() => EVENT_CATALOGUE.parse('approval_request.reversed', 1, { ...about, reason: 'Wrong photos sent.' })).toThrow()
    expect(() => EVENT_CATALOGUE.parse('approval_request.decided_for_party', 1, { ...about, decision: 'APPROVED', decidedForPartyById: IDS.user })).toThrow()
    expect(() => EVENT_CATALOGUE.parse('approval_request.reversal_undone', 1, about)).not.toThrow()
    for (const type of ['approval_request.decided_for_party', 'approval_request.reversed', 'approval_request.reversal_undone']) {
      expect(EVENT_CATALOGUE.get(type, 1).context, type).toBe('approvals-out')
      expect(EVENT_CATALOGUE.get(type, 1).live?.permission, type).toBe('partners.approvals.view')
      expect(EVENT_CATALOGUE.get(type, 1).live?.fields, type).toContain('partyId')
    }
  })
})

// ---- B-PR-30a / B-PR-30b: the refusals with their codes, the words the customer reads, the act a second person grants ----------
describe('decide for the party and put its answer back (B-PR-30a, B-PR-30b)', () => {
  const ASKER = '00000000-0000-4000-8000-0000000000b1'
  const OTHER = '00000000-0000-4000-8000-0000000000b2'
  const GRANTER = '00000000-0000-4000-8000-0000000000b3'

  it('each refusal has its code and the same words as the problems', () => {
    expect(OVERRIDE_REFUSALS).toEqual(['OWN_WORD', 'NOT_OPEN', 'ANSWERED', 'OWN_ASK', 'NOT_ANSWERED', 'REVERSED', 'MONEY'])
    for (const kind of OWN_WORD_KINDS) {
      // owr-ov-a39a48 (BLOCKS A48): a revised order or a proof is decided past the OWN_WORD warning (decideForChecks), no refusal.
      expect(decideForRefusal({ kind, status: 'OPEN', askedById: ASKER }, OTHER)?.code ?? null, kind).toBe((NEVER_DECIDED_KINDS as readonly string[]).includes(kind) ? 'OWN_WORD' : null)
      expect(reverseRefusal({ kind, status: 'APPROVED', reversedAt: null })?.code, kind).toBe('OWN_WORD')
    }
    expect(decideForRefusal({ kind: 'SAMPLE', status: 'OPEN', askedById: ASKER }, OTHER)).toBeNull()
    expect(decideForRefusal({ kind: 'SAMPLE', status: 'OPEN', askedById: ASKER }, ASKER)).toMatchObject({ code: 'OWN_ASK', message: 'You asked for this approval: someone else decides it for the customer.' })
    expect(decideForRefusal({ kind: 'SAMPLE', status: 'REFUSED', askedById: ASKER }, OTHER)?.code).toBe('ANSWERED')
    expect(decideForRefusal({ kind: 'SAMPLE', status: 'WITHDRAWN', askedById: ASKER }, OTHER)?.code).toBe('NOT_OPEN')
    // A request a job made (nobody asked it) may be decided by any office person with the right.
    expect(decideForRefusal({ kind: 'REPROMISE', status: 'OPEN', askedById: null }, OTHER)).toBeNull()
    expect(reverseRefusal({ kind: 'SAMPLE', status: 'OPEN', reversedAt: null })?.code).toBe('NOT_ANSWERED')
    expect(reverseRefusal({ kind: 'SAMPLE', status: 'APPROVED', reversedAt: NOW })?.code).toBe('REVERSED')
    expect(reverseRefusal({ kind: 'ARTWORK', status: 'REFUSED', reversedAt: null })).toBeNull()
    const decided = { decision: 'APPROVED' as const, answer: null, typedName: 'Otto Office', reason: 'Said yes on the phone.' }
    expect(decideForPartyProblems({ kind: 'SAMPLE', status: 'OPEN', askedById: ASKER }, decided, ASKER)[0]?.message).toBe(decideForRefusal({ kind: 'SAMPLE', status: 'OPEN', askedById: ASKER }, ASKER)?.message)
    expect(reverseProblems({ kind: 'SAMPLE', status: 'APPROVED', reversedAt: NOW }, 'x')[0]?.message).toBe(reverseRefusal({ kind: 'SAMPLE', status: 'APPROVED', reversedAt: NOW })?.message)
  })

  it('wall (pure): the customer reads why we decided or put its answer back, never who of us', () => {
    const en = decidedForPartyPageWords('SAMPLE', 'APPROVED', 'The fit matches the approved size set.', 'en')
    expect(en).toBe('Approved — Decided by us for you. We go ahead with what you approved. “The fit matches the approved size set.”')
    expect(decidedForPartyPageWords('FABRIC', 'REFUSED', 'Colour too dark!', 'it')).toBe('Rifiutato — Deciso da noi per voi. Vi ricontattiamo per decidere insieme come procedere. «Colour too dark!»')
    expect(decidedForPartyPageWords('SAMPLE', 'OPEN', 'x', 'en')).toBe('Waiting for the answer')
    expect(en).not.toMatch(/signed by/)
    expect(withReversalWords(en, null, 'en')).toBe(en)
    // Of an answer that was put back, only what was signed is left: never "We go ahead".
    const signed = decidedWords('ARTWORK', 'APPROVED', 'Made-up Buyer', new Date('2026-11-03T09:42:00Z'), 'en', 'Europe/Rome')
    expect(signed).toBe('Approved — signed by Made-up Buyer at 10:42 on 3 Nov. We go ahead with what you approved.')
    expect(withReversalWords(answeredWords(signed, 'ARTWORK', 'APPROVED', 'en'), 'Wrong photos sent.', 'en')).toBe('Approved — signed by Made-up Buyer at 10:42 on 3 Nov. Put back by us: “Wrong photos sent.”')
    expect(withReversalWords(answeredWords(en, 'SAMPLE', 'APPROVED', 'en'), 'Wrong photos sent.', 'en', 'It is asked again.')).toBe('Approved — Decided by us for you. “The fit matches the approved size set.” Put back by us. It is asked again. “Wrong photos sent.”')
    expect(answeredWords(decidedWords('SAMPLE', 'REFUSED', 'Made-up Buyer', new Date('2026-11-03T09:42:00Z'), 'it', 'Europe/Rome'), 'SAMPLE', 'REFUSED', 'it')).toBe('Rifiutato — firmato da Made-up Buyer alle 10:42 del 3 nov.')
    expect(withReversalWords('Approved.', 'Wrong photos sent.', 'en')).toBe('Approved. Put back by us: “Wrong photos sent.”')
    expect(withReversalWords('Approvato.', 'Foto sbagliate.', 'it')).toBe('Approvato. Revocato da noi: «Foto sbagliate.»')
  })

  it('the act a second person grants rides the task preview, and comes back exactly; anything else carries out nothing', () => {
    const decide = { act: 'DECIDE_FOR' as const, decision: 'APPROVED_WITH_CHANGES' as const, answer: 'Shorten the sleeve by 1 cm.', typedName: 'Otto Office', reason: 'Agreed on the phone with their buyer.' }
    expect(overrideChanges(decide).map((change) => change.field)).toEqual(['act', 'status', 'answer', 'typedName', 'reason'])
    expect(overrideOrderOf(overrideChanges(decide))).toEqual(decide)
    const reverse = { act: 'REVERSE' as const, reason: 'The photos were of another sample.' }
    expect(overrideChanges(reverse)).toEqual([{ field: 'act', from: null, to: 'REVERSE' }, { field: 'reversed', from: false, to: true }, { field: 'reason', from: null, to: reverse.reason }])
    expect(overrideOrderOf(overrideChanges(reverse))).toEqual(reverse)
    expect(overrideOrderOf([])).toBeNull()
    expect(overrideOrderOf([{ field: 'status', from: 'OPEN', to: 'DECIDED_FOR_CUSTOMER' }])).toBeNull()
    expect(overrideOrderOf(overrideChanges({ ...decide, reason: '  ' }))).toBeNull()
    expect(overrideOrderOf(overrideChanges(decide).map((change) => (change.field === 'status' ? { ...change, to: 'WITHDRAWN' } : change)))).toBeNull()
    expect(overrideOrderOf(overrideChanges({ ...decide, answer: null }))).toEqual({ ...decide, answer: null })
    // owr-ov-a39a48 (BLOCKS A48): the OWN_WORD override rides the preview too (the yes passes it again); a broken one carries none.
    const own = { ...decide, override: { codes: ['OWN_WORD'], reason: 'Approved by mail (made-up).' } }
    expect(overrideChanges(own).map((change) => change.field)).toEqual(['act', 'status', 'answer', 'typedName', 'reason', 'overrideCodes', 'overrideReason'])
    expect(overrideOrderOf(overrideChanges(own))).toEqual(own)
    const broken = (field: string, to: unknown) => overrideChanges(own).map((change) => (change.field === field ? { ...change, to } : change))
    for (const [field, to] of [['overrideCodes', ['own word']], ['overrideCodes', []], ['overrideCodes', 'OWN_WORD'], ['overrideReason', 'ok'], ['overrideReason', null]] as const) {
      expect(overrideOrderOf(broken(field, to)), `${field} ${JSON.stringify(to)}`).toEqual(decide)
    }
  })

  it('a second person is never the one who asked for the override, nor the one who asked the customer', () => {
    expect(overrideGrantProblem({ requestedById: OTHER, askedById: ASKER }, GRANTER)).toBeNull()
    expect(overrideGrantProblem({ requestedById: OTHER, askedById: ASKER }, OTHER)).toMatch(/second person/)
    expect(overrideGrantProblem({ requestedById: OTHER, askedById: ASKER }, ASKER)).toMatch(/You asked the customer for this approval/)
    expect(overrideGrantProblem({ requestedById: OTHER, askedById: null }, ASKER)).toBeNull()
  })

  // B-PR-40 (schema wave 5/5): a decided round or swatch is put back now; only one that no longer holds the answer is held.
  it('a decided sample round goes back under review (and its gate waits again), a swatch is undecided; a record that no longer holds the answer says so', () => {
    expect(reverseVerdict({ kind: 'SAMPLE', recordType: 'SampleRound', sampleKind: 'PRE_PRODUCTION', cut: null, passedGate: true, applied: false })).toMatchObject({ possible: true, effects: ['ROUND_UNDER_REVIEW', 'GATE_WAITING'] })
    expect(reverseVerdict({ kind: 'SAMPLE', recordType: 'SampleRound', sampleKind: 'FIT', cut: null, passedGate: false, applied: false })).toMatchObject({ possible: true, effects: ['ROUND_UNDER_REVIEW'] })
    expect(reverseVerdict({ kind: 'FABRIC', recordType: 'SampleSwatch', cut: null, passedGate: false, applied: false })).toMatchObject({ possible: true, effects: ['SWATCH_UNDECIDED'] })
    expect(reverseVerdict({ kind: 'SAMPLE', recordType: 'SampleRound', sampleKind: 'PRE_PRODUCTION', cut: { day: '2026-11-10', leather: true }, passedGate: true, applied: false })).toMatchObject({ possible: false, code: 'LEATHER_CUT' })
    expect(ANSWER_NOT_ON_RECORD_WORDS.SampleRound.en).toMatch(/^The sample round no longer holds this answer/)
    expect(ANSWER_NOT_ON_RECORD_WORDS.SampleSwatch.it).toMatch(/campione di materiale/)
  })
})

// ---- owb-b8 (the Owner's pick (b) of 2026-11-28): the office designer asks for a design approval, never reads every approval ----
describe('owb-b8: the office designer holds partners.approvals.ask, never .view — no approval event reaches it live', () => {
  const T = '00000000-0000-4000-8000-0000000000e1'
  const C = '00000000-0000-4000-8000-0000000000e2'
  const P = '00000000-0000-4000-8000-0000000000e3'
  const about = { requestId: '00000000-0000-4000-8000-0000000000e4', kind: 'ARTWORK', recordType: 'SalesOrder', recordId: '00000000-0000-4000-8000-0000000000e5', partyId: P }
  const PAYLOADS: Readonly<Record<string, Record<string, unknown>>> = {
    'approval_request.asked': { ...about, dueAt: '2026-12-05T12:00:00.000Z', linkId: '00000000-0000-4000-8000-0000000000e6', taskId: '00000000-0000-4000-8000-0000000000e7', files: 1 },
    'approval_request.answered': { ...about, status: 'APPROVED', via: 'PORTAL', markedUp: false },
    'approval_request.withdrawn': about,
    'approval_request.expired': about,
  }
  const envelopeOf = (type: string, payload: unknown): EventEnvelope => ({
    eventId: '0190a000-0000-7000-8000-0000000000e8',
    type,
    version: 1,
    context: EVENT_CATALOGUE.get(type, 1).context,
    tenantId: T,
    companyId: C,
    siteId: null,
    subject: about.requestId,
    correlationId: 'req-b8',
    causationId: null,
    source: 'test',
    occurredAt: '2026-11-28T10:00:00.000Z',
    payload,
  })
  const officeWith = (key: string): Actor => ({ audience: 'office', tenantId: T, grants: [{ permissions: [...templateOf(key)!.permissions], companies: 'all', sites: 'all', parties: 'all' }] })

  it('the designer template asks, never sees every approval; the live rule of the approval events is still partners.approvals.view', () => {
    expect(templateOf('designer')!.permissions).toContain('partners.approvals.ask')
    expect(templateOf('designer')!.permissions).not.toContain('partners.approvals.view')
    for (const type of Object.keys(PAYLOADS)) expect(EVENT_CATALOGUE.get(type, 1).live?.permission, type).toBe('partners.approvals.view')
  })

  it('an approval event reaches sales live, never the designer (even one asked on an order it is on)', () => {
    for (const [type, payload] of Object.entries(PAYLOADS)) {
      const message = liveMessageFor(envelopeOf(type, payload), EVENT_CATALOGUE.get(type, 1))
      expect(message, type).not.toBeNull()
      expect(liveViewFor(message!, officeWith('sales'), EVENT_CATALOGUE), type).not.toBeNull()
      expect(liveViewFor(message!, officeWith('designer'), EVENT_CATALOGUE), type).toBeNull()
    }
  })
})
// ---- end owb-b8

// ---- owr-buildc-ns9f (no-stops § 3): the customer's mail or PDF rides on the second person's preview and comes back with the order ----
describe('owr-buildc-ns9f: the decision for the customer carries its mail or PDF through the preview', () => {
  const decide = { act: 'DECIDE_FOR' as const, decision: 'APPROVED' as const, answer: null, typedName: 'Made-up Person', reason: 'Made-up: their buyer said yes by mail.' }
  const fileId = '0190f0e2-8181-7000-8000-00000000e001'
  it('on the preview when there is one, never otherwise; back as it went', () => {
    expect(overrideChanges({ ...decide, evidenceFileId: fileId }).at(-1)).toEqual({ field: 'evidenceFileId', from: null, to: fileId })
    expect(overrideOrderOf(overrideChanges({ ...decide, evidenceFileId: fileId }))).toEqual({ ...decide, evidenceFileId: fileId })
    expect(overrideChanges(decide).map((change) => change.field)).not.toContain('evidenceFileId')
    expect(overrideOrderOf(overrideChanges(decide))).toEqual(decide)
  })
  it('a preview naming something that is no id carries no file (the database checks the file again)', () => {
    expect(overrideOrderOf([...overrideChanges(decide), { field: 'evidenceFileId', from: null, to: 'not-a-file' }])).toEqual(decide)
    expect(overrideOrderOf([...overrideChanges(decide), { field: 'evidenceFileId', from: null, to: 42 }])).toEqual(decide)
  })
})
// ---- end owr-buildc-ns9f

// s2 end check (X03): only a request whose record says an amount carries the price key; the link and the portal read the same page.
describe('priceFactsPart', () => {
  it('a concession, a design proof, a sample: no priced fact, no price key at all', () => {
    const part = priceFactsPart([])
    expect(part).toEqual({})
    expect('priceFacts' in part).toBe(false)
  })
  it('a changed order with a priced change: its own amounts under the price grain', () => {
    const facts = [{ label: 'New total', value: '€ 1,200.00' }, { label: 'Fee', value: '€ 40.00' }]
    const part = priceFactsPart(facts)
    expect(part).toEqual({ priceFacts: facts })
    expect(part.priceFacts).not.toBe(facts) // a copy: the page never hands out the adapter's own array
  })
})
