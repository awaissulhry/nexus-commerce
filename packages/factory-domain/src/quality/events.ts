import { z } from 'zod'
import { defineEvent, /* B-PR-09 */ livePartyId, livePartyIds } from '../events/define'
import { CR_VI_EVIDENCE, EVIDENCE_RULES, LAB_TESTS, LOT_DOCUMENT_KINDS } from './lab/rules'
import { FOUR_EYES_RULES, REVERSAL_REASONS, SECOND_PERSON_REASONS, SERIALS_TO } from './release/rules'
// B-W2a-26: the defect library, the disposition codes and quality holds.
import { DEFECT_LIBRARY_CHANGES, DISPOSITION_CODE_CHANGES, HOLD_CHANGED_FIELDS } from './holds/changes'
import { HOLD_QUARANTINE, HOLD_SUBJECT_TYPES } from './holds/rules'
// B-W2a-47: nonconformances.
import { CONTAINMENT_CHANGES, DECISION_CHANGES, NCR_CHANGED_FIELDS } from './ncr/changes'
import { CONTAINMENT_KINDS, NCR_SOURCES, NCR_STAGES } from './ncr/rules'
import { DEFECT_CLASSES } from './defects/rules'
// B-W2a-65: customer complaints.
import { CHANGED_FIELDS as COMPLAINT_CHANGED_FIELDS, COMPLAINT_CATEGORIES, COMPLAINT_CHANNELS, COMPLAINT_SEVERITIES, COMPLAINT_STATUSES } from './complaints/rules'
// B-W2b-90: the defect vocabulary (cause codes, leather grades).
import { VOCABULARY_CHANGES, VOCABULARY_LISTS } from './defects/vocabulary'
// B-W2b-93: AQL profiles, their assignments, and the sampling plan an inspection takes from them.
import { ASSIGNMENT_CHANGES, PROFILE_CHANGES, PROFILE_SOURCES } from './aql/profiles'

/**
 * The quality module's events (plan A1 §3.4). The lab step (B-W1-34, modules/quality/lab) emits them in the command that
 * decides: `lot.test_recorded` once per lab result of a lot (a later FAIL on a released lot also emits `lot.blocked`
 * with the work orders it went to), `lot.document_attached` once per supplier document, `lot.hold_cleared` when the
 * receiver's hold is cleared, `lot.released` when a lot leaves quarantine or a blocked lot is released again (its
 * stock is usable: planning nets it, the pick list offers it), `lot.rejected` (final) and `lot.blocked`;
 * `quality.settings_changed` when the Cr VI evidence rule changes. They reach the lot, receipt, stock and test screens of
 * the office (quality.lots.view). No cost, price or person's name in a payload.
 *
 * The final inspection and release (B-W1-45, modules/quality/final): `quality.inspection_opened`, `…_decided` (PASSED or
 * FAILED, the computed result, an override), `…_cancelled`; `quality.garments_released` once per release (why a second
 * person signed, if one did), `quality.release_reversed` once per reversal (the PPE register entry it opened), and
 * `quality.release_rule_changed` when the four-eyes rule or its list of customers changes (Q1). They reach the
 * inspection screens of the office (quality.inspections.view) and the site's floor devices (the bench).
 *
 * The defect library, the disposition codes and quality holds (B-W2a-26, modules/quality/{defects,holds}):
 * `quality.defects_changed` / `quality.dispositions_changed` when codes are added, changed, retired or deleted (the
 * pickers read the library again); `quality.hold_placed` once per hold (the work orders it put ON_HOLD),
 * `quality.hold_released` once per release (the work orders it lifted), `quality.hold_changed` when its owner, expected
 * release or notes change. Holds reach the office's hold screens (quality.holds.view) and the site's floor devices (an
 * open card of a held bundle, lot or work order holds its action with the reason). No cost, price or name in a payload.
 *
 * Nonconformances (B-W2a-47, modules/quality/ncr): `ncr.created` once per NCR raised (from which record), `ncr.changed`
 * when its content, owner, containment due time, links or PPE register entry change, `ncr.stage_changed` for each move
 * of its stage (the board's lanes; a close names the holds it closed), `ncr.containment_changed` for each containment
 * action added, changed, done or cancelled (the hold it placed or names), `ncr.decision_changed` for each decision
 * added, changed, removed, approved or carried out (the stock moves posted, the follow-up made), `ncr.hold_closed` when
 * the NCR closes a hold it decides. They reach the NCR screens of the office (quality.ncr.view). No cost, price or name.
 *
 * Customer complaints (B-W2a-65, modules/quality/complaints): `complaint.received` once per complaint logged (numbered),
 * `complaint.changed` when its facts or internal note change (which fields), `complaint.triaged` for each triage (the
 * category, severity and answer due; a re-triage too), `complaint.safety_raised` once, when a complaint is first found to
 * be about safety (the owner and quality are told: platform/notifications; its PPE register entry is opened in the same
 * command), `complaint.safety_acknowledged` once, when the owner acknowledges it, `complaint.status_changed` for each move
 * (investigating, answered, back to investigating, closed). They reach the complaint screens of the office
 * (quality.complaints.view: the triage count, the tiles, the safety banner). Ids, numbers and codes only.
 *
 * The defect vocabulary (B-W2b-90, modules/quality/defects causes.ts and grades.ts): `quality.vocabulary_changed` when cause
 * codes or leather grades are added, changed, retired, made active again or deleted, or a starter set is added (which list,
 * which change, which codes): the pickers of the office and the site's floor devices read the vocabulary again. Codes only.
 *
 * AQL profiles (B-W2b-93, modules/quality/aql): `quality.aql_profile_changed` when a company's profile is added, changed,
 * retired, made active again or made the default; `quality.aql_assignment_changed` when a profile is assigned to a customer,
 * a style or both, replaces the pair's earlier one, or an assignment ends (the profiles card and the calculator read them
 * again: quality.aql.view); `quality.inspection_sampling_set` when an open final inspection takes its sampling plan from a
 * profile (code letter, sample, acceptance numbers: the inspection screens and the bench read it again). Ids and codes only.
 *
 * B-PR-09 (the brand wall): the inspection and release events carry `partyId`, their work order's one customer's id (null:
 * none); the hold events carry `partyIds`, the customers of the goods held (each once; [] when the goods name none or one of
 * them names no customer). So the office's live screens send them only to people who reach those customers (events/live.ts).
 */
const complaintLive = { permission: 'quality.complaints.view', fields: ['complaintId', 'number'] } as const
const complaintStatus = z.enum(COMPLAINT_STATUSES)
const lotStatus = z.enum(['QUARANTINE', 'RELEASED', 'REJECTED', 'BLOCKED'])

export const events = [
  defineEvent({
    type: 'lot.test_recorded',
    context: 'quality',
    description: "A lab result of a lot was recorded with its report: the verdict against the lot's limit and what it did to the lot.",
    payload: z.strictObject({
      lotId: z.uuid(),
      code: z.string(),
      resultId: z.uuid(),
      test: z.enum(LAB_TESTS),
      verdict: z.enum(['PASS', 'FAIL']),
      evidence: z.enum(CR_VI_EVIDENCE),
      fileId: z.uuid(),
      /** The lot's Cr VI status and quality status after the result. */
      crViStatus: z.enum(['PASS', 'FAIL']),
      qualityStatus: lotStatus,
      /** A FAIL on new evidence after a PASS (it supersedes the earlier result). */
      laterFail: z.boolean(),
    }),
    live: { permission: 'quality.lots.view', fields: ['lotId', 'code', 'verdict', 'crViStatus', 'qualityStatus'] },
  }),
  defineEvent({
    type: 'lot.document_attached',
    context: 'quality',
    description: "A supplier document was attached to a lot (a PPE component's certificate, an LWG certificate, a test report).",
    payload: z.strictObject({ lotId: z.uuid(), code: z.string(), documentId: z.uuid(), kind: z.enum(LOT_DOCUMENT_KINDS), fileId: z.uuid() }),
    live: { permission: 'quality.lots.view', fields: ['lotId', 'code', 'kind'] },
  }),
  defineEvent({
    type: 'lot.hold_cleared',
    context: 'quality',
    description: 'The hold the receiver placed on a lot at receipt was checked and cleared by the quality role.',
    payload: z.strictObject({ lotId: z.uuid(), code: z.string() }),
    live: { permission: 'quality.lots.view', fields: ['lotId', 'code'] },
  }),
  defineEvent({
    type: 'lot.released',
    context: 'quality',
    description: 'A lot was released by the quality role, every check passed: its stock is usable (planning nets it, it may be issued).',
    payload: z.strictObject({ lotId: z.uuid(), code: z.string(), itemId: z.uuid(), from: z.enum(['QUARANTINE', 'BLOCKED']) }),
    live: { permission: 'quality.lots.view', fields: ['lotId', 'code', 'from'] },
  }),
  defineEvent({
    type: 'lot.rejected',
    context: 'quality',
    description: 'A lot was rejected (final): it goes back to the supplier or is scrapped, and is never used.',
    payload: z.strictObject({ lotId: z.uuid(), code: z.string(), itemId: z.uuid(), from: z.enum(['QUARANTINE', 'BLOCKED']) }),
    live: { permission: 'quality.lots.view', fields: ['lotId', 'code', 'from'] },
  }),
  defineEvent({
    type: 'lot.blocked',
    context: 'quality',
    description: 'A released lot was blocked (a later chromium VI FAIL, or a finding with its reason): not usable; the work orders it went to are named.',
    payload: z.strictObject({
      lotId: z.uuid(),
      code: z.string(),
      itemId: z.uuid(),
      cause: z.enum(['CR_VI_FAIL', 'FINDING']),
      /** Every work order that took stock of the lot (the issue ledger). */
      workOrderIds: z.array(z.uuid()),
    }),
    live: { permission: 'quality.lots.view', fields: ['lotId', 'code', 'cause'] },
  }),
  defineEvent({
    type: 'quality.settings_changed',
    context: 'quality',
    description: 'What counts as chromium VI evidence (Q14) changed, for a company or tenant-wide.',
    payload: z.strictObject({ companyId: z.uuid().nullable(), crViEvidenceRule: z.enum(EVIDENCE_RULES), previousRule: z.enum(EVIDENCE_RULES), loosened: z.boolean() }),
    live: { permission: 'quality.lots.view', fields: ['companyId', 'crViEvidenceRule'] },
  }),
  defineEvent({
    type: 'quality.inspection_opened',
    context: 'quality',
    description: "A final inspection of a work order's finished garments was opened (at the bench or in the office).",
    // number: the work order's; inspectionNumber: the inspection's own (its company's INSPECTION series).
    payload: z.strictObject({ inspectionId: z.uuid(), inspectionNumber: z.string(), workOrderId: z.uuid(), number: z.string(), /* B-PR-09 */ partyId: livePartyId(), lotSize: z.number().int(), postedBy: z.enum(['FLOOR', 'OFFICE']) }),
    live: { permission: 'quality.inspections.view', floor: 'quality.inspections.view', fields: ['inspectionId', 'inspectionNumber', 'workOrderId', 'number'] },
  }),
  defineEvent({
    type: 'quality.inspection_decided',
    context: 'quality',
    description: 'A final inspection was signed: PASSED or FAILED, with the computed result and whether the inspector overrode it (QHS-013).',
    payload: z.strictObject({
      inspectionId: z.uuid(),
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      status: z.enum(['PASSED', 'FAILED']),
      computedResult: z.enum(['PASS', 'FAIL']),
      overridden: z.boolean(),
      postedBy: z.enum(['FLOOR', 'OFFICE']),
    }),
    live: { permission: 'quality.inspections.view', floor: 'quality.inspections.view', fields: ['inspectionId', 'workOrderId', 'number', 'status'] },
  }),
  defineEvent({
    type: 'quality.inspection_cancelled',
    context: 'quality',
    description: 'An open final inspection was abandoned (started by mistake), with the reason.',
    payload: z.strictObject({ /* B-PR-09 */ partyId: livePartyId(), inspectionId: z.uuid(), workOrderId: z.uuid(), number: z.string() }),
    live: { permission: 'quality.inspections.view', floor: 'quality.inspections.view', fields: ['inspectionId', 'workOrderId', 'number'] },
  }),
  defineEvent({
    type: 'quality.garments_released',
    context: 'quality',
    description: "Garments of a work order's cell were released to be packed and shipped (QHS-058), by an inspector who made none of them; why a second person signed, if one had to.",
    payload: z.strictObject({
      releaseId: z.uuid(),
      /** The release's own number (its company's RELEASE series); `number` is the work order's. */
      releaseNumber: z.string(),
      inspectionId: z.uuid(),
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      workOrderSizeId: z.uuid(),
      quantity: z.number().int(),
      serialIds: z.array(z.uuid()),
      secondPersonReasons: z.array(z.enum(SECOND_PERSON_REASONS)),
      postedBy: z.enum(['FLOOR', 'OFFICE']),
    }),
    live: { permission: 'quality.inspections.view', floor: 'quality.inspections.view', fields: ['releaseId', 'releaseNumber', 'workOrderId', 'number', 'workOrderSizeId'] },
  }),
  defineEvent({
    type: 'quality.release_waits',
    context: 'quality',
    description: 'A basket passed its final check and could not be released in the same act: a paper or a label is missing, or a second person must release it. Who can clear it is told.',
    payload: z.strictObject({
      inspectionId: z.uuid(),
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(),
      bundleId: z.uuid(),
      code: z.string(),
      waits: z.array(z.string().min(1).max(40)).min(1),
    }),
    live: { permission: 'quality.inspections.view', floor: 'quality.inspections.view', fields: ['inspectionId', 'workOrderId', 'bundleId'] },
  }),
  defineEvent({
    type: 'quality.release_reversed',
    context: 'quality',
    description: 'Released garments were taken back before they shipped (corrective action, Reg. 2016/425 art. 8(8)); serials back to rework or scrapped; the PPE register entry it opened.',
    payload: z.strictObject({
      reversalId: z.uuid(),
      releaseId: z.uuid(),
      workOrderId: z.uuid(),
      number: z.string(),
      partyId: livePartyId(), // B-PR-09
      workOrderSizeId: z.uuid(),
      quantity: z.number().int(),
      /** Null for a quick undo (`quiet`): the releaser's own, before the next step; it names no reason and opens no register entry. */
      reasonCode: z.enum(REVERSAL_REASONS).nullable(),
      quiet: z.boolean().optional(),
      serialIds: z.array(z.uuid()),
      serialsTo: z.enum(SERIALS_TO).nullable(),
      registerEntryId: z.uuid().nullable(),
    }),
    live: { permission: 'quality.inspections.view', floor: 'quality.inspections.view', fields: ['reversalId', 'releaseId', 'workOrderId', 'number', 'workOrderSizeId'] },
  }),
  defineEvent({
    type: 'quality.release_rule_changed',
    context: 'quality',
    description: 'Who releases finished garments changed (Owner answer Q1): the four-eyes rule or the customers that always need a second person, for a company or tenant-wide.',
    payload: z.strictObject({
      companyId: z.uuid().nullable(),
      releaseFourEyes: z.enum(FOUR_EYES_RULES).nullable(),
      previousRule: z.enum(FOUR_EYES_RULES).nullable(),
      customersAdded: z.array(z.uuid()),
      customersRemoved: z.array(z.uuid()),
      loosened: z.boolean(),
    }),
    live: { permission: 'quality.inspections.view', fields: ['companyId', 'releaseFourEyes'] },
  }),
  // owr-ov-d (BLOCKS D22, D45): quality is told when a batch style's garments went on a shipment before their release.
  defineEvent({
    type: 'quality.unreleased_shipped',
    context: 'quality',
    description: "A batch style's garments went on a shipment before quality released them (D22), or goods made elsewhere were recorded so (D45), with a reason; quality is told.",
    payload: z.strictObject({
      shipmentId: z.uuid(),
      /** The shipment's number. */
      number: z.string(),
      partyId: livePartyId(),
      /** The cells shipped beyond their releases, and how many garments beyond. */
      cells: z.array(z.strictObject({ workOrderId: z.uuid(), workOrderSizeId: z.uuid(), garments: z.number().int().positive() })).min(1),
    }),
    live: { permission: 'quality.inspections.view', fields: ['shipmentId', 'number'] },
  }),
  // ---- B-W2a-26: the defect library, the disposition codes, quality holds -------------------------------------------
  defineEvent({
    type: 'quality.defects_changed',
    context: 'quality',
    description: 'Codes of the defect library were added, changed, retired, made active again or deleted, or the starter set was added: pickers read the library again.',
    payload: z.strictObject({ change: z.enum(DEFECT_LIBRARY_CHANGES), codes: z.array(z.string().min(1).max(40)).min(1).max(500) }),
    live: { permission: 'quality.defects.view', fields: ['change', 'codes'] },
  }),
  defineEvent({
    type: 'quality.dispositions_changed',
    context: 'quality',
    description: 'Disposition codes were added, changed, set inactive or active again, or the standard ones were added.',
    payload: z.strictObject({ change: z.enum(DISPOSITION_CODE_CHANGES), codes: z.array(z.string().min(1).max(40)).min(1).max(100) }),
    live: { permission: 'quality.defects.view', fields: ['change', 'codes'] },
  }),
  defineEvent({
    type: 'quality.hold_placed',
    context: 'quality',
    description: 'Goods were put on hold (QHS-074, MES-008): lots, hides, work orders, bundles, garment serials, shipments or parcels of one site; the work orders it put ON_HOLD.',
    payload: z.strictObject({
      partyIds: livePartyIds(), // B-PR-09
      holdId: z.uuid(),
      subjectType: z.enum(HOLD_SUBJECT_TYPES),
      subjectIds: z.array(z.uuid()).min(1).max(100),
      reasonCode: z.string().min(1).max(40),
      sourceType: z.string().nullable(),
      sourceId: z.uuid().nullable(),
      placedBy: z.enum(['USER', 'WORKER', 'SYSTEM']),
      quarantine: z.enum(HOLD_QUARANTINE),
      workOrdersHeld: z.array(z.uuid()),
    }),
    live: { permission: 'quality.holds.view', floor: 'floor.work', fields: ['holdId', 'subjectType', 'subjectIds', 'workOrdersHeld'] },
  }),
  defineEvent({
    type: 'quality.hold_released',
    context: 'quality',
    description: 'A hold was released with an e-signature by someone other than who placed it (and, for garments, who made them); the work orders it lifted back to where they were.',
    payload: z.strictObject({
      partyIds: livePartyIds(), // B-PR-09
      holdId: z.uuid(),
      subjectType: z.enum(HOLD_SUBJECT_TYPES),
      subjectIds: z.array(z.uuid()).min(1).max(100),
      workOrdersLifted: z.array(z.uuid()),
    }),
    live: { permission: 'quality.holds.view', floor: 'floor.work', fields: ['holdId', 'subjectType', 'subjectIds', 'workOrdersLifted'] },
  }),
  defineEvent({
    type: 'quality.hold_changed',
    context: 'quality',
    description: "A hold's owner, expected release or notes changed.",
    payload: z.strictObject({ /* B-PR-09 */ partyIds: livePartyIds(), holdId: z.uuid(), fields: z.array(z.enum(HOLD_CHANGED_FIELDS)).min(1) }),
    live: { permission: 'quality.holds.view', fields: ['holdId', 'fields'] },
  }),
  // ---- B-W2a-47: nonconformances ----------------------------------------------------------------------------------------
  defineEvent({
    type: 'ncr.created',
    context: 'quality',
    description: 'A nonconformance (NCR) was raised, by hand or from a record (an inspection, a bundle, a lot, a receipt, a return, a complaint, a supplier claim, a hold); its number, severity and where it came from.',
    payload: z.strictObject({
      ncrId: z.uuid(),
      number: z.string(),
      source: z.enum(NCR_SOURCES),
      sourceType: z.string().nullable(),
      sourceId: z.uuid().nullable(),
      severity: z.enum(DEFECT_CLASSES),
      workOrderId: z.uuid().nullable(),
      lotId: z.uuid().nullable(),
      /** The holds it decides from the start (raised from a hold). */
      holdIds: z.array(z.uuid()),
      registerEntryId: z.uuid().nullable(),
    }),
    live: { permission: 'quality.ncr.view', fields: ['ncrId', 'number', 'severity', 'source'] },
  }),
  defineEvent({
    type: 'ncr.changed',
    context: 'quality',
    description: "An NCR's content, owner, containment due time, linked records or PPE register entry changed.",
    payload: z.strictObject({ ncrId: z.uuid(), number: z.string(), fields: z.array(z.enum(NCR_CHANGED_FIELDS)).min(1) }),
    live: { permission: 'quality.ncr.view', fields: ['ncrId', 'number', 'fields'] },
  }),
  defineEvent({
    type: 'ncr.stage_changed',
    context: 'quality',
    description: 'An NCR moved on its board: contained, decided, closed with an e-signature (the holds it closed) or cancelled.',
    payload: z.strictObject({ ncrId: z.uuid(), number: z.string(), from: z.enum(NCR_STAGES), to: z.enum(NCR_STAGES), holdsClosed: z.array(z.uuid()) }),
    live: { permission: 'quality.ncr.view', fields: ['ncrId', 'number', 'from', 'to'] },
  }),
  defineEvent({
    type: 'ncr.containment_changed',
    context: 'quality',
    description: 'A containment action of an NCR was added, changed, done (with its evidence, a hold it placed or names) or cancelled.',
    payload: z.strictObject({ ncrId: z.uuid(), number: z.string(), actionId: z.uuid(), seq: z.number().int(), kind: z.enum(CONTAINMENT_KINDS), change: z.enum(CONTAINMENT_CHANGES), holdId: z.uuid().nullable() }),
    live: { permission: 'quality.ncr.view', fields: ['ncrId', 'number', 'actionId', 'change'] },
  }),
  defineEvent({
    type: 'ncr.decision_changed',
    context: 'quality',
    description: 'A decision of an NCR (a quantity and its disposition) was added, changed, removed, approved by another person or carried out (the stock moves it posted, the record it opened).',
    payload: z.strictObject({
      ncrId: z.uuid(),
      number: z.string(),
      decisionId: z.uuid(),
      seq: z.number().int(),
      dispositionCode: z.string(),
      change: z.enum(DECISION_CHANGES),
      quantity: z.string(),
      approvalRequired: z.boolean(),
      stockMoveIds: z.array(z.uuid()),
      followUpType: z.string().nullable(),
      followUpId: z.uuid().nullable(),
    }),
    live: { permission: 'quality.ncr.view', fields: ['ncrId', 'number', 'decisionId', 'change'] },
  }),
  defineEvent({
    type: 'ncr.hold_closed',
    context: 'quality',
    description: 'An NCR closed a hold it decides (the goods were decided in it); the work orders the hold lifted.',
    payload: z.strictObject({ ncrId: z.uuid(), number: z.string(), holdId: z.uuid(), workOrdersLifted: z.array(z.uuid()) }),
    live: { permission: 'quality.ncr.view', fields: ['ncrId', 'number', 'holdId'] },
  }),
  // B-W2a-67 (design quality.inspections qi-assign): the office assigned an open inspection to its inspector (or cleared it).
  defineEvent({
    type: 'quality.inspection_assigned',
    context: 'quality',
    description: 'An open final inspection was assigned to its inspector before it is decided, or its assignment was cleared (no name: who is in the inspection).',
    payload: z.strictObject({ inspectionId: z.uuid(), workOrderId: z.uuid(), number: z.string(), /* B-PR-09 */ partyId: livePartyId(), assigned: z.boolean() }),
    live: { permission: 'quality.inspections.view', fields: ['inspectionId', 'workOrderId', 'number'] },
  }),
  // B-W2a-65: customer complaints (ids, numbers and codes; never the customer's words, a name or an amount).
  defineEvent({
    type: 'complaint.received',
    context: 'quality',
    description: "A customer's complaint was logged (numbered from the company's COMPLAINT series), with how it came in and what it is about.",
    payload: z.strictObject({ complaintId: z.uuid(), number: z.string(), partyId: z.uuid(), channel: z.enum(COMPLAINT_CHANNELS), salesOrderId: z.uuid().nullable(), shipmentId: z.uuid().nullable(), returnId: z.uuid().nullable(), styleId: z.uuid().nullable() }),
    live: { ...complaintLive, fields: ['complaintId', 'number', 'channel'] },
  }),
  defineEvent({
    type: 'complaint.changed',
    context: 'quality',
    description: "A complaint's facts (what it is about, the customer's words or reference) or its internal note changed.",
    payload: z.strictObject({ complaintId: z.uuid(), number: z.string(), fields: z.array(z.enum(COMPLAINT_CHANGED_FIELDS)) }),
    live: complaintLive,
  }),
  defineEvent({
    type: 'complaint.triaged',
    context: 'quality',
    description: 'A complaint was triaged by quality (or triaged again): its category, severity, owner and the day the answer is due.',
    payload: z.strictObject({ complaintId: z.uuid(), number: z.string(), category: z.enum(COMPLAINT_CATEGORIES), severity: z.enum(COMPLAINT_SEVERITIES), ownerId: z.uuid(), answerDueOn: z.string(), from: complaintStatus, to: complaintStatus }),
    live: { ...complaintLive, fields: ['complaintId', 'number', 'category', 'to'] },
  }),
  defineEvent({
    type: 'complaint.safety_raised',
    context: 'quality',
    description: 'A complaint was found to be about safety (Reg. (EU) 2016/425 art. 8(4)): the owner and quality are told at once, and its PPE register entry is opened in the same step.',
    payload: z.strictObject({ complaintId: z.uuid(), number: z.string(), styleId: z.uuid().nullable(), registerEntryId: z.uuid().nullable(), raisedById: z.uuid().nullable() }),
    live: { ...complaintLive, fields: ['complaintId', 'number', 'registerEntryId'] },
  }),
  defineEvent({
    type: 'complaint.safety_acknowledged',
    context: 'quality',
    description: "The owner acknowledged a safety complaint's alert: the safety banner no longer shows it.",
    payload: z.strictObject({ complaintId: z.uuid(), number: z.string(), acknowledgedById: z.uuid() }),
    live: complaintLive,
  }),
  defineEvent({
    type: 'complaint.status_changed',
    context: 'quality',
    description: 'A complaint moved: its investigation started, it was answered, it went back to investigating, or it closed (with a reason).',
    payload: z.strictObject({ complaintId: z.uuid(), number: z.string(), from: complaintStatus, to: complaintStatus }),
    live: { ...complaintLive, fields: ['complaintId', 'number', 'from', 'to'] },
  }),
  // B-W2b-17: who releases a hold and the default containment time, as settings (QualitySettings, W2b schema wave 2).
  defineEvent({
    type: 'quality.hold_rule_changed',
    context: 'quality',
    description: 'Who releases a quality hold changed for a company or tenant-wide: whether the person who placed a hold may release it too.',
    payload: z.strictObject({ companyId: z.uuid().nullable(), placerMayRelease: z.boolean().nullable(), previous: z.boolean().nullable(), loosened: z.boolean() }),
    live: { permission: 'quality.holds.view', fields: ['companyId', 'placerMayRelease'] },
  }),
  defineEvent({
    type: 'ncr.settings_changed',
    context: 'quality',
    description: "The default containment time of new NCRs changed for a company or tenant-wide (hours after the problem was found).",
    payload: z.strictObject({ companyId: z.uuid().nullable(), defaultContainmentHours: z.number().int().nullable(), previous: z.number().int().nullable() }),
    live: { permission: 'quality.ncr.view', fields: ['companyId', 'defaultContainmentHours'] },
  }),
  // ---- B-W2b-90: the defect vocabulary (cause codes, leather grades) ---------------------------------------------------
  defineEvent({
    type: 'quality.vocabulary_changed',
    context: 'quality',
    description: 'Cause codes or leather grades were added, changed, retired, made active again or deleted, or the starter set was added: the pickers read the vocabulary again.',
    payload: z.strictObject({ list: z.enum(VOCABULARY_LISTS), change: z.enum(VOCABULARY_CHANGES), codes: z.array(z.string().min(1).max(40)).min(1).max(200) }),
    live: { permission: 'quality.defects.view', floor: 'floor.work', fields: ['list', 'change', 'codes'] },
  }),
  // ---- B-W2b-93: AQL profiles and the sampling plan an inspection takes from one ------------------------------------------
  defineEvent({
    type: 'quality.aql_profile_changed',
    context: 'quality',
    description: "A company's AQL profile was added, changed, retired, made active again or made the company's default (critical stays 0).",
    payload: z.strictObject({ companyId: z.uuid(), profileId: z.uuid(), code: z.string().min(1).max(40), change: z.enum(PROFILE_CHANGES) }),
    live: { permission: 'quality.aql.view', fields: ['companyId', 'profileId', 'code', 'change'] },
  }),
  defineEvent({
    type: 'quality.aql_assignment_changed',
    context: 'quality',
    description: 'An AQL profile was assigned to a customer, a style or a style of one customer (replacing the earlier assignment of the pair), or an assignment ended.',
    payload: z.strictObject({
      companyId: z.uuid(),
      assignmentId: z.uuid(),
      profileId: z.uuid(),
      customerId: z.uuid().nullable(),
      styleId: z.uuid().nullable(),
      change: z.enum(ASSIGNMENT_CHANGES),
      /** REPLACED: the assignment of the same pair this one ended. */
      replacedId: z.uuid().nullable(),
    }),
    live: { permission: 'quality.aql.view', fields: ['companyId', 'assignmentId', 'profileId', 'change'] },
  }),
  defineEvent({
    type: 'quality.inspection_sampling_set',
    context: 'quality',
    description: 'An open final inspection took its sampling plan from an AQL profile (ISO 2859-1): the code letter, the sample and the acceptance numbers, and where the profile came from.',
    payload: z.strictObject({
      partyId: livePartyId(), // B-PR-09
      inspectionId: z.uuid(),
      workOrderId: z.uuid(),
      profileId: z.uuid(),
      source: z.enum(PROFILE_SOURCES),
      codeLetter: z.string().max(1).nullable(),
      lotSize: z.number().int(),
      sampleSize: z.number().int(),
      acceptMajor: z.number().int(),
      acceptMinor: z.number().int(),
    }),
    live: { permission: 'quality.inspections.view', floor: 'quality.inspections.view', fields: ['inspectionId', 'workOrderId', 'profileId', 'codeLetter', 'sampleSize'] },
  }),
] as const
