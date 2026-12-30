import { createElement } from 'react'
import { defineDesignScreen } from '../../../../lib/design/design-screen'
import { at, COMPANY_ID, inShell, PREFIX, ROLE_PERMISSIONS, uid, type RoleCase } from '../../../quality/_shared/fixtures'
import { failedRead, reading, ready } from '../../../quality/_shared/model'
import type { CertificateDetail, CertificateFile } from '../api'
import { BRANDS, byNumber, CERTIFICATES, COMPANIES, COVERAGE_0001, coveredBy, demoCoverage, demoDetail, JACKET, PROTECTOR, refusedFor, STYLE_FACTS, STYLE_OPTIONS, TODAY, TROUSERS } from '../fixtures'
import { blankCheck, blankCoverage, certCan, defaultLapseDate, draftOf, lapseSummary, threadPartyOf, type CertificateRecordModel, type LapseAnswer, type LapseModel, type RecordTab } from '../model'
import { FIRST_PRODUCT_REVIEW, EXPIRED_RENEWAL, renewalsModel, RENEWAL_STATES, REVIEWS, TOURING_RENEWAL, URBAN_RENEWAL, URBAN_RENEWED } from '../renewals/fixtures'
import { CertificateRecordView } from './view/CertificateRecordView'
import { DEPTH_GARMENT, DEPTH_GARMENT_TYPED, DEPTH_GLOVE, DEPTH_GLOVE_DRAFT, DEPTH_OWN, DEPTH_OWN_NO_BASE, DEPTH_OWN_SUSPENDED, DEPTH_PROTECTOR, DEPTH_STATES, depthModel, GLOVE_DRAFT } from '../depth/demo/fixtures'
import { BODY_0000, BODY_9990, bodiesModel, SUPPLIERS } from '../depth/bodies-demo/fixtures'
// B-TH-267: the certificate's docked thread (made-up; the page mounts the office's OfficeRecordThread docked).
import { designDockedThread } from '../../../_shared/record-frame/fixtures'

/**
 * SCR-051 — the certificate record, made-up data only (the CERT-DEMO-… register of SCR-050; "Demo Test Lab" 0000). Each
 * case is one state the Owner reviews: a valid certificate with its coverage per style (colourway × size), the parts it
 * covers and the lapse check that shows what the gate refuses the day after its last valid day; a draft not ready and
 * one ready to register with the confirm; editing a draft's details with the five-year rule; suspended, withdrawn and
 * expired certificates; the status dialogs; Add coverage for a style and for a part; End coverage; Check a garment; the
 * Notified body & PDF tab (B-TH-267: the body, then the PDF on its own route); the thread docked beside every tab (RecordFrame,
 * Activity's tools in the thread's "⋯"; the holding brand its only party, our own company's certificate notes only); loading,
 * failed, not found; the role cases.
 */

interface RecordCase {
  readonly model: CertificateRecordModel
  readonly role: RoleCase
  /** B-TH-267: whether the case draws the docked thread (a person with threads.read on a certificate that is read). */
  readonly thread: boolean
}

const idleLapse = (validTo: string): LapseModel => ({ date: defaultLapseDate(validTo), state: 'idle', done: 0, total: 0, capped: false, summary: null })

function recordCase(detail: CertificateDetail | null, over: Partial<CertificateRecordModel> = {}, role: RoleCase = 'owner', thread = true): RecordCase {
  return {
    role,
    thread,
    model: {
      prefix: PREFIX,
      tab: 'coverage' as RecordTab,
      can: certCan(ROLE_PERMISSIONS[role]),
      today: TODAY,
      companies: COMPANIES,
      brands: BRANDS,
      detail: detail ? ready(detail) : reading(),
      styles: STYLE_FACTS,
      sameBody: null,
      files: null,
      notice: null,
      dialog: null,
      edit: null,
      statusReason: '',
      coverageDraft: blankCoverage(),
      endReason: '',
      check: null,
      lapse: idleLapse(detail?.validTo ?? TODAY),
      busy: false,
      dialogProblem: null,
      dialogLines: [],
      personId: null,
      renewals: null,
      ...over,
    },
  }
}

function RecordDesign({ model }: { model: RecordCase }) {
  const detail = model.model.detail.value
  // B-TH-267: the ONE thread docked beside every tab — the holding brand its only party (our own company's certificate: notes only).
  const party = detail ? threadPartyOf(detail, model.model.brands) : null
  const thread = model.thread && detail && model.model.can.threads ? designDockedThread({ recordType: 'Certificate', record: detail.number, party: party ? { name: party.name, role: 'customer' } : null }) : null
  const page = createElement(CertificateRecordView, { model: model.model, thread })
  return inShell('/compliance/certificates', page, model.role)
}

// ---- the certificates of the cases ------------------------------------------------------------------------------------

const valid = demoDetail(byNumber('CERT-DEMO-0001'), COVERAGE_0001)
const draftCertificate = byNumber('CERT-DEMO-0005')
const draftNotReady = demoDetail(draftCertificate, [], false)
const draftReady = demoDetail(draftCertificate, [demoCoverage(11, draftCertificate.id, { styleId: JACKET.id, style: { id: JACKET.id, code: JACKET.code, name: JACKET.name }, sizes: ['50', '52', '54'] })], true)
const suspended = demoDetail(byNumber('CERT-DEMO-0004'), [demoCoverage(12, byNumber('CERT-DEMO-0004').id, { styleId: JACKET.id, style: { id: JACKET.id, code: JACKET.code, name: JACKET.name }, colourwayIds: [JACKET.colourways[2]!.id] })])
const withdrawn = demoDetail(byNumber('CERT-DEMO-0007'), [demoCoverage(13, byNumber('CERT-DEMO-0007').id, { itemId: uid('5505', 2), item: { id: uid('5505', 2), code: 'DEMO-PROT-SCHIENA', name: 'Demo back protector level 1' }, status: 'ARCHIVED', updatedAt: at(9, 10) })])
const expired = demoDetail(byNumber('CERT-DEMO-0006'), [])

// The lapse check of CERT-DEMO-0001 on the day after its last valid day: the jacket is refused everywhere but RED 48–54,
// which another certificate still covers; the trousers it covers are refused.
const lapseDate = defaultLapseDate(valid.validTo)
const answers: LapseAnswer[] = []
for (const colourway of JACKET.colourways)
  for (const size of colourway.offeredSizes) {
    const cell = { styleId: JACKET.id, styleCode: JACKET.code, colourwayId: colourway.id, colourwayCode: colourway.code, size }
    answers.push({
      cell,
      result:
        colourway.code === 'RED'
          ? coveredBy(byNumber('CERT-DEMO-0008'), JACKET, colourway.id, size, lapseDate)
          : refusedFor(JACKET, colourway.id, size, lapseDate, [{ code: 'certificate_expired', message: `Certificate CERT-DEMO-0001 ended on ${valid.validTo}.`, certificateId: valid.id }]),
    })
  }
for (const size of ['46', '48', '50', '52'])
  answers.push({
    cell: { styleId: TROUSERS.id, styleCode: TROUSERS.code, colourwayId: TROUSERS.colourways[0]!.id, colourwayCode: 'BLK', size },
    result: refusedFor(TROUSERS, TROUSERS.colourways[0]!.id, size, lapseDate, [{ code: 'certificate_expired', message: `Certificate CERT-DEMO-0001 ended on ${valid.validTo}.`, certificateId: valid.id }]),
  })
const lapseDone: LapseModel = { date: lapseDate, state: 'done', done: answers.length, total: answers.length, capped: false, summary: lapseSummary(answers) }
const lapseRunning: LapseModel = { date: lapseDate, state: 'running', done: 9, total: answers.length, capped: false, summary: null }
const lapseToday: LapseModel = { date: TODAY, state: 'done', done: 4, total: 4, capped: false, summary: lapseSummary(answers.slice(0, 4).map((answer) => ({ cell: answer.cell, result: coveredBy(valid, JACKET, answer.cell.colourwayId, answer.cell.size) }))) }

const file = (n: number, name: string, extra: Partial<CertificateFile> = {}): CertificateFile => ({
  id: uid('5507', n),
  companyId: COMPANY_ID,
  recordType: 'Certificate',
  recordId: valid.id,
  kind: 'CERTIFICATE',
  originalName: name,
  contentType: 'application/pdf',
  sizeBytes: 482_113,
  status: 'AVAILABLE',
  visibility: ['OFFICE'],
  retainUntil: '2039-03-11T23:59:59.999Z',
  quarantineReason: null,
  availableAt: at(3, 10),
  createdAt: at(3, 10),
  version: 1,
  ...extra,
})
const FILES: CertificateFile[] = [file(1, 'demo-cert-0001.pdf'), file(2, 'demo-type-examination-report.pdf', { kind: 'ATTACHMENT', sizeBytes: 1_204_550, createdAt: at(4, 12) })]

const sameBody = ready(CERTIFICATES.filter((entry) => entry.notifiedBodyNumber === valid.notifiedBodyNumber && entry.id !== valid.id))

// W2a (B-W2a-66): the Renewals tab of CERT-DEMO-0002 (ends 2026-11-23: every alert fired, the renewal under way).
const urban = demoDetail(byNumber('CERT-DEMO-0002'), [demoCoverage(21, byNumber('CERT-DEMO-0002').id, { styleId: JACKET.id, style: { id: JACKET.id, code: JACKET.code, name: JACKET.name } })])
const renewalsTab = (detail: CertificateDetail, over: Parameters<typeof renewalsModel>[0] = {}, role: RoleCase = 'owner') => recordCase(detail, { tab: 'renewals', renewals: renewalsModel(over) }, role)
const answerDraft = (over: Partial<ReturnType<typeof renewalsModel>['draft']> = {}) => ({ ...renewalsModel().draft, ...over })

// W2b (B-W2b-255): certificates in depth — the body from the directory, the levels, the own-brand base, the parts' suppliers.
const protectorCertificate = byNumber('CERT-DEMO-0003')
const protector = demoDetail(protectorCertificate, [
  demoCoverage(31, protectorCertificate.id, { itemId: PROTECTOR.id, item: PROTECTOR, note: 'Shoulder protectors of the touring jackets.', version: 2 }),
  demoCoverage(32, protectorCertificate.id, { itemId: uid('5505', 2), item: { id: uid('5505', 2), code: 'DEMO-PROT-GOMITO', name: 'Demo elbow protector level 2' } }),
])
const own = demoDetail(byNumber('CERT-DEMO-0008'), [demoCoverage(33, byNumber('CERT-DEMO-0008').id, { styleId: JACKET.id, style: { id: JACKET.id, code: JACKET.code, name: JACKET.name }, colourwayIds: [JACKET.colourways[1]!.id] })])
const ownDraft = { ...own, status: 'DRAFT' as const, version: 1, nextStatuses: ['VALID' as const, 'WITHDRAWN' as const] }
const gloveDraft = demoDetail(GLOVE_DRAFT, [], false)
const depthCase = (detail: CertificateDetail, depth: Parameters<typeof depthModel>[0], over: Partial<CertificateRecordModel> = {}, role: RoleCase = 'owner', depthOver: Parameters<typeof depthModel>[1] = {}) => recordCase(detail, { depth: depthModel(depth, depthOver), ...over }, role)

export const designScreen = defineDesignScreen<RecordCase>({
  screen: 'SCR-051',
  title: 'Certificate record (coverage, lapse check, status)',
  view: RecordDesign,
  cases: [
    { id: 'valid', label: 'Valid: coverage per style, the parts, the lapse check ready', model: recordCase(valid), note: 'Registered: only its status changes. The jacket covers every colourway and size; the trousers only BLK 46–52.' },
    { id: 'some-customers', label: 'A person of some customers: the part is named, the two styles of another customer are only counted', model: recordCase({ ...valid, coverage: valid.coverage.filter((entry) => entry.itemId) }), note: 'The brand wall: the count in the words of the list, no name.' },
    { id: 'lapse-refused', label: 'Lapse check: the day after its last valid day', model: recordCase(valid, { lapse: lapseDone }), note: 'What the gate would refuse and why; what that stops (release, label, shipping); RED still covered by another certificate.' },
    { id: 'lapse-running', label: 'Lapse check running', model: recordCase(valid, { lapse: lapseRunning }) },
    { id: 'lapse-today', label: 'Lapse check today: all covered', model: recordCase(valid, { lapse: lapseToday }) },
    { id: 'draft-not-ready', label: 'Draft: no PDF, nothing covered yet', model: recordCase(draftNotReady), note: 'Register is held with the first open check.' },
    { id: 'draft-ready', label: 'Draft ready to register', model: recordCase(draftReady) },
    { id: 'register', label: 'Register: the confirm with its checks', model: recordCase(draftReady, { dialog: { kind: 'register' } }) },
    { id: 'register-held', label: 'Register held: the checks that are open', model: recordCase(draftNotReady, { dialog: { kind: 'register' } }) },
    {
      id: 'register-refused',
      label: 'Register refused by the API (its sentences under our words)',
      model: recordCase(draftReady, { dialog: { kind: 'register' }, dialogProblem: 'write.invalid', dialogLines: ["Certificate CERT-DEMO-0005 cannot become VALID: the certificate's PDF from the notified body, uploaded on the certificate."] }),
    },
    { id: 'edit', label: 'Draft details: editing, the five-year rule', model: recordCase(draftReady, { edit: { draft: { ...draftOf(draftReady), validTo: '2031-12-31' }, touched: ['validTo'], busy: false, problem: null, lines: [] } }) },
    { id: 'suspended', label: 'Suspended by the notified body', model: recordCase(suspended), note: 'Reinstate is the primary; the body’s words under the banner.' },
    { id: 'suspend-dialog', label: 'Mark suspended: the impact first, the body’s words', model: recordCase(valid, { dialog: { kind: 'status', move: 'suspend' }, statusReason: 'Notified body letter DEMO-NB-2026-121.' }) },
    { id: 'withdraw-dialog', label: 'Mark withdrawn (final)', model: recordCase(valid, { dialog: { kind: 'status', move: 'withdraw' } }) },
    { id: 'reinstate-dialog', label: 'Reinstate a suspended certificate', model: recordCase(suspended, { dialog: { kind: 'status', move: 'reinstate' } }) },
    { id: 'withdrawn', label: 'Withdrawn: covers nothing', model: recordCase(withdrawn) },
    { id: 'expired', label: 'Expired: what it covered is refused', model: recordCase(expired) },
    {
      id: 'coverage-add',
      label: 'Add coverage: a style, some colourways, sizes 50–54',
      model: recordCase(draftReady, { dialog: { kind: 'coverage' }, coverageDraft: { ...blankCoverage(), style: ready(TROUSERS), allColours: false, colourwayIds: [TROUSERS.colourways[0]!.id], wholeRange: false, sizes: ['50', '52', '54'] } }),
    },
    { id: 'coverage-search', label: 'Add coverage: searching a style', model: recordCase(draftReady, { dialog: { kind: 'coverage' }, coverageDraft: { ...blankCoverage(), query: 'touring', styles: ready(STYLE_OPTIONS) } }) },
    { id: 'coverage-held', label: 'Add coverage: the style is covered already', model: recordCase(valid, { dialog: { kind: 'coverage' }, coverageDraft: { ...blankCoverage(), style: ready(JACKET) } }) },
    { id: 'coverage-item', label: 'Add coverage: a protector', model: recordCase(valid, { dialog: { kind: 'coverage' }, coverageDraft: { ...blankCoverage(), target: 'item', item: { ...PROTECTOR, code: 'DEMO-PROT-GOMITO', name: 'Demo elbow protector level 2', kind: 'PROTECTOR', isPpeComponent: true } } }) },
    { id: 'end-coverage', label: 'End coverage (archived with the reason)', model: recordCase(valid, { dialog: { kind: 'endCoverage', coverageId: COVERAGE_0001[1]!.id }, endReason: 'Trousers moved to CERT-DEMO-0008.' }) },
    { id: 'check', label: 'Check a garment from the certificate', model: recordCase(valid, { dialog: { kind: 'check' }, check: { ...blankCheck(TODAY), style: ready(JACKET), colourwayId: JACKET.colourways[0]!.id, size: '52', result: coveredBy(valid, JACKET, JACKET.colourways[0]!.id, '52') } }) },
    { id: 'body', label: 'Notified body: other certificates from 0000', model: recordCase(valid, { tab: 'body', sameBody }) },
    // B-TH-267: Files merged into Notified body & PDF (the PDF keeps its own route); Activity went (its tools in the thread's "⋯").
    { id: 'body-pdf', label: 'Notified body & PDF: the body, then the PDF kept 10 years after its last day', model: recordCase(valid, { tab: 'body', sameBody, files: ready(FILES) }) },
    { id: 'body-pdf-empty', label: 'Notified body & PDF: a draft without its PDF', model: recordCase(draftNotReady, { tab: 'body', sameBody: ready([]), files: ready([]) }) },
    { id: 'thread-docked', label: 'The thread docked beside the coverage: our own certificate, office notes only', model: recordCase(valid) },
    { id: 'thread-brand', label: 'The thread of a brand-held certificate: Reply to the brand only', model: recordCase(own, { tab: 'coverage' }), note: 'The brand that holds the certificate is the thread’s only party (the API’s rule).' },
    { id: 'product', label: 'Product developer (production manager): every write held', model: recordCase(draftReady, {}, 'production', false), note: 'Reads everything; Register, Edit, Add coverage and the moves say why they are held.' },
    { id: 'quality', label: 'Quality (inspector): registers and keeps coverage', model: recordCase(draftReady, {}, 'inspector') },
    { id: 'no-permission', label: 'Sales: not for this role', model: recordCase(valid, {}, 'sales', false) },
    { id: 'loading', label: 'Loading', model: recordCase(null, {}, 'owner', false) },
    { id: 'error', label: "The API didn't answer", model: recordCase(null, { detail: failedRead('problem.unavailable') }, 'owner', false) },
    { id: 'not-found', label: 'Not found (another company’s certificate)', model: recordCase(null, { detail: failedRead('problem.notFound') }, 'owner', false) },
    { id: 'w2a-renewals', label: 'W2a Renewals: the alerts fired, the renewal under way', model: renewalsTab(urban), note: 'The five-year bar with the window and the 180 / 90 / 30-day marks; each alert in words (whom it told, when); the task’s steps; the application recorded after the window; Link the new certificate is the next step. Below: the changes to the approved type (one waiting, one told, one approved).' },
    { id: 'w2a-renewals-before', label: 'W2a Renewals: years left, the window opens in 2028', model: renewalsTab(valid, { renewals: ready(TOURING_RENEWAL), reviews: ready([]) }), note: 'Start renewal is the next step; the alert timers are set once the dates come near; no changes since issue.' },
    { id: 'w2a-examined', label: 'W2a A first product: nothing was made of version 1, which version did the body examine?', model: renewalsTab(valid, { renewals: ready(TOURING_RENEWAL), reviews: ready([FIRST_PRODUCT_REVIEW]) }), note: 'Two answers: the version of now (the decision with its reason ready to read) or the one before (tell the body). Until then the label stays held.' },
    { id: 'w2a-start', label: 'W2a Start renewal: the task as it will be made', model: renewalsTab(valid, { renewals: ready(TOURING_RENEWAL), dialog: { kind: 'start' } }), note: 'For me, a colleague or nobody yet; the steps in Italian or English; nothing is sent to the notified body.' },
    { id: 'w2a-applied', label: 'W2a Record the application: a day after the window', model: renewalsTab(urban, { renewals: ready({ ...URBAN_RENEWAL, renewal: { ...URBAN_RENEWAL.renewal!, appliedOn: null, reference: null, inWindow: null }, nextStep: 'APPLY' }), dialog: { kind: 'applied' } }), note: 'Recorded anyway: whether a late application is taken is the notified body’s decision.' },
    { id: 'w2a-link', label: 'W2a Link the new certificate', model: renewalsTab(urban, { dialog: { kind: 'link' }, draft: answerDraft({ successorId: URBAN_RENEWAL.candidates[0]!.id }) }) },
    { id: 'w2a-link-none', label: 'W2a Link held: no registered certificate yet', model: renewalsTab(urban, { renewals: ready({ ...URBAN_RENEWAL, candidates: [] }), dialog: { kind: 'link' } }) },
    { id: 'w2a-renewed', label: 'W2a Renewed: the alerts stopped, one style not carried over', model: renewalsTab(urban, { renewals: ready(URBAN_RENEWED) }) },
    { id: 'w2a-expired', label: 'W2a Renewals of an expired certificate', model: renewalsTab(demoDetail(byNumber('CERT-DEMO-0006'), []), { renewals: ready(EXPIRED_RENEWAL), reviews: ready([]) }) },
    { id: 'w2a-notify', label: 'W2a Tell the notified body (recorded, nothing sent)', model: renewalsTab(urban, { dialog: { kind: 'notify', reviewId: REVIEWS[0]!.id } }) },
    { id: 'w2a-not-needed', label: 'W2a Not needed: held without the reason', model: renewalsTab(urban, { dialog: { kind: 'notNeeded', reviewId: REVIEWS[0]!.id } }) },
    { id: 'w2a-answer', label: 'W2a Record the answer: approved, its PDF chosen', model: renewalsTab(urban, { dialog: { kind: 'answer', reviewId: REVIEWS[1]!.id }, draft: answerDraft({ fileName: 'demo-answer-0412.pdf', reference: 'DEMO-ADD-0008' }) }) },
    { id: 'w2a-answer-held', label: 'W2a Record the answer: held without the notified body’s letter', model: renewalsTab(urban, { dialog: { kind: 'answer', reviewId: REVIEWS[1]!.id }, draft: answerDraft({ decision: 'REFUSED' }) }) },
    { id: 'w2a-refused', label: 'W2a A renewal step refused by the API', model: renewalsTab(urban, { dialog: { kind: 'link' }, draft: answerDraft({ successorId: URBAN_RENEWAL.candidates[0]!.id }), problem: 'ren.write.refused', lines: ['Certificate CERT-DEMO-0009 is DRAFT: register the new certificate first (a draft may still change).'] }) },
    { id: 'w2a-selected', label: 'W2a Changes: two selected (Export 2)', model: renewalsTab(urban, { selected: [REVIEWS[0]!.id, REVIEWS[1]!.id] }) },
    { id: 'w2a-product', label: 'W2a Product developer: reads, every renewal step held', model: renewalsTab(urban, {}, 'production') },
    { id: 'w2a-loading', label: 'W2a Renewals loading', model: recordCase(urban, { tab: 'renewals', renewals: RENEWAL_STATES.loading }) },
    { id: 'w2a-error', label: 'W2a Renewals could not be read', model: recordCase(urban, { tab: 'renewals', renewals: RENEWAL_STATES.error }) },
    { id: 'w2b-body', label: 'W2b Notified body: from the directory, listed for protective motorcycle clothing ✓, NANDO', model: depthCase(valid, DEPTH_GARMENT, { tab: 'body' }), note: 'Name, number, address, contact, what it is notified for; NANDO opens the Commission’s site in a new tab; the other certificates from 0000.' },
    { id: 'w2b-body-typed', label: 'W2b Notified body: typed only, the directory has 0000 — pick it', model: depthCase(valid, DEPTH_GARMENT_TYPED, { tab: 'body' }) },
    { id: 'w2b-body-not-listed', label: 'W2b Notified body 9990: not listed for protective clothing (a warning)', model: depthCase(valid, { ...DEPTH_GARMENT, body: { ...DEPTH_GARMENT.body, directory: BODY_9990, scope: BODY_9990.clothing } }, { tab: 'body' }), note: 'A warning to open the NANDO entry, never a refusal: NANDO’s own list wins.' },
    { id: 'w2b-pick', label: 'W2b Pick from the directory (a draft: the number fills in)', model: depthCase(gloveDraft, DEPTH_GLOVE_DRAFT, { tab: 'body' }, 'owner', { dialog: { kind: 'pickBody' }, draft: { ...depthModel(null).draft, bodyId: BODY_0000.id } }) },
    { id: 'w2b-pick-registered', label: 'W2b Pick on a registered certificate: only its own body, once', model: depthCase(valid, DEPTH_GARMENT_TYPED, { tab: 'body' }, 'owner', { dialog: { kind: 'pickBody' }, draft: { ...depthModel(null).draft, bodyId: BODY_0000.id } }) },
    {
      id: 'w2b-pick-refused',
      label: 'W2b Pick refused by the API (its words under ours)',
      model: depthCase(valid, DEPTH_GARMENT_TYPED, { tab: 'body' }, 'owner', { dialog: { kind: 'pickBody' }, draft: { ...depthModel(null).draft, bodyId: BODY_0000.id }, problem: 'write.refused', lines: ["Certificate CERT-DEMO-0001 was issued by notified body 0000 (as typed from it): the directory's body 9990 is another one."] }),
    },
    { id: 'w2b-five-years', label: 'W2b Coverage: the five-year check ✓ beside the details', model: depthCase(valid, DEPTH_GARMENT), note: 'The brand certificate CERT-DEMO-0008 rests on this one.' },
    { id: 'w2b-glove', label: 'W2b A glove certificate: level 1 KP, the marking "1KP"', model: depthCase(expired, DEPTH_GLOVE), note: 'Gloves stay off until the Owner says they are made (the rule is switched off).' },
    { id: 'w2b-glove-draft', label: 'W2b A glove draft: no levels yet', model: depthCase(gloveDraft, DEPTH_GLOVE_DRAFT) },
    { id: 'w2b-levels', label: 'W2b Glove levels dialog: level 2 with knuckle protection', model: depthCase(gloveDraft, DEPTH_GLOVE_DRAFT, {}, 'owner', { dialog: { kind: 'levels' }, draft: { ...depthModel(null).draft, levels: { level: '2', knuckle: 'KP' } } }) },
    { id: 'w2b-levels-held', label: 'W2b Glove levels dialog: held without the level', model: depthCase(gloveDraft, DEPTH_GLOVE_DRAFT, {}, 'owner', { dialog: { kind: 'levels' }, draft: { ...depthModel(null).draft, levels: { knuckle: 'KP' } } }) },
    { id: 'w2b-parts', label: 'W2b Protector: zones and the parts with their supplier and article code', model: depthCase(protector, DEPTH_PROTECTOR), note: 'A lot from another supplier is not covered at incoming; the elbow protector names no supplier yet (any supplier).' },
    { id: 'w2b-supplier', label: 'W2b Name the supplier of a part', model: depthCase(protector, DEPTH_PROTECTOR, {}, 'owner', { dialog: { kind: 'supplier', coverageId: uid('5506', 32) }, draft: { ...depthModel(null).draft, supplierId: SUPPLIERS[1]!.id, articleCode: 'FD2-GOM-L2' } }) },
    { id: 'w2b-supplier-named', label: 'W2b A named supplier: only its article code changes', model: depthCase(protector, DEPTH_PROTECTOR, {}, 'owner', { dialog: { kind: 'supplier', coverageId: uid('5506', 31) }, draft: { ...depthModel(null).draft, supplierId: SUPPLIERS[0]!.id, articleCode: 'DA-SH-L2-B' } }) },
    { id: 'w2b-own', label: 'W2b Own brand: the brand’s certificate on CERT-DEMO-0001, both valid', model: depthCase(own, DEPTH_OWN), note: 'It outlives its base by 446 days: from the base’s end the gate refuses.' },
    { id: 'w2b-own-suspended', label: 'W2b Own brand: the base suspended — the gate refuses', model: depthCase(own, DEPTH_OWN_SUSPENDED) },
    { id: 'w2b-own-draft', label: 'W2b Own brand draft: no base yet', model: depthCase(ownDraft, DEPTH_OWN_NO_BASE) },
    { id: 'w2b-base', label: 'W2b Pick the base certificate', model: depthCase(ownDraft, DEPTH_OWN_NO_BASE, {}, 'owner', { dialog: { kind: 'base' }, draft: { ...depthModel(null).draft, baseId: valid.id } }) },
    { id: 'w2b-bodies', label: 'W2b Notified bodies… from the tab (the directory pop-up)', model: depthCase(valid, DEPTH_GARMENT, { tab: 'body', bodies: bodiesModel() }) },
    { id: 'w2b-product', label: 'W2b Product developer: reads, every depth write held', model: depthCase(valid, { ...DEPTH_GARMENT_TYPED, mayManage: false }, { tab: 'body' }, 'production'), note: 'Pick from the directory says why it is held.' },
    { id: 'w2b-depth-loading', label: 'W2b Depth loading (Notified body tab)', model: recordCase(valid, { tab: 'body', depth: DEPTH_STATES.loading }) },
    { id: 'w2b-depth-error', label: 'W2b Depth could not be read', model: recordCase(valid, { tab: 'body', depth: DEPTH_STATES.error }), note: 'Said in words with Try again; the rest of the record stays usable.' },
    { id: 'w2b-depth-error-coverage', label: 'W2b Depth could not be read (Coverage tab)', model: recordCase(valid, { depth: DEPTH_STATES.error }) },
  ],
})
