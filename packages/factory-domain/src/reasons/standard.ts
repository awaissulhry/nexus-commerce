import { W1_SCAN_REASONS } from '../production/scans/reasons'
import type { ReasonCodeList, ReasonList } from './lists'

/**
 * The standard reasons (B-W2a-18; moved here from factory-db's seed/reasons.ts so the API gives them to a tenant at
 * run time): a base list for every ReasonCode list in Italian and English, with an icon of the design system's tag set
 * and one of its swatches, and an "Other" that asks for a note (office) or a photo (floor) where a list needs one; the
 * operation screen's scrap and rework reasons are W1's (production/scans W1_SCAN_REASONS). Made-up wording a factory
 * edits. A tenant gets them when a list of it has no reason at all (the API's daily job and at the worker's start), or
 * when a person asks for the missing ones ("Add the standard reasons"); a code a tenant already has is never touched.
 */

export interface StandardReason {
  readonly code: string
  readonly labelIt: string
  readonly labelEn: string
  readonly icon: string | null
  readonly colour: string | null
  readonly needsDetail: boolean
}

type Row = readonly [code: string, labelIt: string, labelEn: string, icon: string | null, colour: string | null, needsDetail?: boolean]

// The design system's swatches (packages/ui tokens/colors.ts tagSwatches); rules.ts REASON_COLOURS lists them all.
const BLUE = '#1f6fde'
const AMBER = '#b87503'
const RED = '#e5484d'
const ORANGE = '#ea580c'
const EMERALD = '#059669'
const VIOLET = '#8b5cf6'
const INDIGO = '#6366f1'
const PINK = '#be185d'

const OTHER = (icon: string | null = null): Row => ['OTHER', 'Altro', 'Other', icon, null, true]

const ROWS: Readonly<Record<ReasonCodeList, readonly Row[]>> = {
  PAUSE: [
    ['MATERIAL_WAIT', 'Attesa materiale', 'Waiting for material', 'package', AMBER],
    ['MACHINE', 'Macchina ferma', 'Machine stopped', 'alert', RED],
    ['INSTRUCTIONS', 'Attesa istruzioni', 'Waiting for instructions', 'flag', BLUE],
    ['BREAK', 'Pausa', 'Break', 'clock', EMERALD],
    OTHER(),
  ],
  DOWNTIME: [
    ['BREAKDOWN', 'Guasto', 'Breakdown', 'alert', RED],
    ['SETUP', 'Attrezzaggio', 'Set-up', 'zap', AMBER],
    ['PLANNED_MAINTENANCE', 'Manutenzione programmata', 'Planned maintenance', 'calendar', BLUE],
    ['POWER', 'Mancanza di corrente', 'Power cut', 'zap', ORANGE],
    OTHER(),
  ],
  HELP_CALL: [
    ['TEAM_LEADER', 'Capo squadra', 'Team leader', 'flag', BLUE],
    ['QUALITY', 'Qualità', 'Quality', 'shield', VIOLET],
    ['MAINTENANCE', 'Manutenzione', 'Maintenance', 'alert', RED],
    ['MATERIAL', 'Materiale', 'Material', 'package', AMBER],
    ['SAFETY', 'Sicurezza', 'Safety', 'shield', RED],
    // owb-fl3 (order workflow S5, pick C; BASE-LANDED "known reds"): the floor's problems and asks are help-call types by these
    // codes (factory-domain production/baskets/signals); listed here so the office's routing names them (MATERIAL is above).
    ['DAMAGED', 'Pezzo rovinato', 'Damaged piece', 'alert', RED],
    ['UNCLEAR', 'Disegno non chiaro', 'Design not clear', 'flag', BLUE],
    ['MACHINE', 'Problema alla macchina', 'Machine problem', 'zap', ORANGE],
    ['PAPER', 'Pagina persa o rovinata', 'Page lost or damaged', 'bookmark', AMBER],
    ['ASK_LOGO', 'Domanda: manca il logo', 'Ask: logo missing', 'star', INDIGO],
    ['ASK_PATCH', 'Domanda: manca la toppa', 'Ask: patch missing', 'shirt', VIOLET],
    ['ASK_TO_PATCH', 'Domanda: mandarlo al reparto toppe', 'Ask: send it to the patch team', 'truck', BLUE],
    ['ASK_UNCLEAR', 'Domanda: disegno non chiaro', 'Ask: design not clear', 'flag', INDIGO],
    ['ASK_OTHER', 'Domanda: altro', 'Ask: something else', null, PINK],
    // owb-fl-lm4 (order workflow S5, the LM round): the team leader's "Ask the office for help" (factory-domain
    // production/baskets/team-day), the production manager's at once (no escalation, never a station tile).
    ['TEAM_PEOPLE', 'Squadra: più persone oggi', 'Team: more people today', 'flag', VIOLET],
    ['TEAM_OTHER_TEAM', "Squadra: un'altra squadra per un ordine", 'Team: another team for an order', 'truck', VIOLET],
    ['TEAM_LESS_WORK', 'Squadra: troppo lavoro questa settimana', 'Team: too much work this week', 'clock', VIOLET],
    // The one-tap ask of a locked basket; its words were given once to the factories of that day, so a new factory needs them here.
    ['ASK_ACCESS', 'Domanda: fammi lavorare su questo cesto', 'Ask: let me work on this basket', 'shield', VIOLET],
  ],
  ADJUSTMENT: [
    ['COUNT_ERROR', 'Errore di conteggio', 'Count error', null, BLUE],
    ['NOT_FOUND', 'Non trovato', 'Not found', null, AMBER],
    ['FOUND', 'Ritrovato', 'Found', null, EMERALD],
    ['DAMAGED', 'Danneggiato', 'Damaged', 'alert', RED],
    OTHER(),
  ],
  HOLD: [
    ['QUALITY_CHECK', 'Verifica qualità', 'Quality check', 'shield', VIOLET],
    ['MISSING_CERTIFICATE', 'Certificato mancante', 'Missing certificate', 'award', AMBER],
    ['CUSTOMER_REQUEST', 'Richiesta del cliente', 'Customer request', 'flag', BLUE],
    ['SUPPLIER_CHECK', 'Verifica fornitore', 'Supplier check', 'truck', INDIGO],
    OTHER(),
  ],
  CANCEL: [
    ['CUSTOMER_REQUEST', 'Richiesta del cliente', 'Customer request', null, BLUE],
    ['DUPLICATE', 'Duplicato', 'Duplicate', null, null],
    ['PRICE', 'Prezzo', 'Price', null, AMBER],
    ['LEAD_TIME', 'Tempi di consegna', 'Lead time', 'clock', ORANGE],
    OTHER(),
  ],
  WRITE_OFF: [
    ['DAMAGED', 'Danneggiato', 'Damaged', 'alert', RED],
    ['EXPIRED', 'Scaduto', 'Expired', 'calendar', AMBER],
    ['OBSOLETE', 'Obsoleto', 'Obsolete', 'box', INDIGO],
    ['LOST', 'Smarrito', 'Lost', null, ORANGE],
    OTHER('camera'),
  ],
  RETURN: [
    ['WRONG_SIZE', 'Taglia errata', 'Wrong size', 'shirt', BLUE],
    ['DEFECT', 'Difetto', 'Defect', 'alert', RED],
    ['DAMAGED_IN_TRANSIT', 'Danneggiato nel trasporto', 'Damaged in transit', 'truck', ORANGE],
    ['WRONG_ITEM', 'Articolo errato', 'Wrong item', 'package', AMBER],
    OTHER('camera'),
  ],
  DISCREPANCY: [
    ['SHORT', 'Quantità mancante', 'Short', 'package', AMBER],
    ['OVER', 'Quantità in eccesso', 'Over', 'package', BLUE],
    ['WRONG_ITEM', 'Articolo errato', 'Wrong item', 'box', ORANGE],
    ['DAMAGED', 'Danneggiato', 'Damaged', 'alert', RED],
  ],
  CLAIM: [
    ['QUALITY', 'Difetto di qualità', 'Quality defect', 'shield', VIOLET],
    ['SHORT_DELIVERY', 'Fornitura incompleta', 'Short delivery', 'package', AMBER],
    ['LATE_DELIVERY', 'Consegna in ritardo', 'Late delivery', 'clock', ORANGE],
    ['WRONG_ITEM', 'Articolo errato', 'Wrong item', 'box', RED],
    OTHER(),
  ],
  DOWNGRADE: [['GRAIN_DEFECT', 'Difetto del fiore', 'Grain defect', 'leaf', AMBER], ['SHADE', 'Differenza di tonalità', 'Shade difference', 'sun', PINK], ['REPAIRED', 'Riparato', 'Repaired', 'shirt', BLUE], OTHER()],
  // W2b-5 (B-W2b-276): why an approver said no to a request (ApprovalTask.rejectReasonCode); the words why are always asked too.
  APPROVAL_REJECT: [
    ['OVER_BUDGET', 'Fuori budget', 'Over budget', 'alert', RED],
    ['NEEDS_CHANGES', 'Da modificare', 'Needs changes', 'flag', AMBER],
    ['MISSING_INFO', 'Informazioni mancanti', 'Missing information', 'clock', BLUE],
    ['NOT_NEEDED', 'Non necessario', 'Not needed', 'box', VIOLET],
    OTHER(),
  ],
  // W2b-5 (B-W2b-280; SAL-175): why a line's price was changed by hand (the waterfall's MANUAL step); a note is asked too.
  PRICE_ADJUSTMENT: [
    ['LOYALTY', 'Fedeltà del cliente', 'Loyalty', 'award', VIOLET],
    ['COMPETITION', 'Concorrenza', 'Competition', 'flag', RED],
    ['VOLUME', 'Volume', 'Volume', 'package', BLUE],
    ['GOODWILL', 'Cortesia', 'Goodwill', null, EMERALD],
    ['REWORK', 'Rilavorazione', 'Rework', 'shirt', AMBER],
    ['TARGET_PRICE', 'Prezzo obiettivo', 'Target price', 'percent', INDIGO],
    OTHER(),
  ],
  // W2b-6 (B-W2b-363; SCM-020, B-W2b-315): what a supplier's document is (StoredFile.documentTypeCode), the vault's asks
  // (purchasing/qualification/vault.ts ASKED_BY_KIND codes) and an ISO 9001 certificate.
  SUPPLIER_DOCUMENT_TYPE: [
    ['DURC', 'DURC (regolarità contributiva)', 'DURC (social contributions)', 'shield', BLUE],
    ['LWG_AUDIT', 'Audit LWG', 'LWG audit', 'leaf', EMERALD],
    ['ISO_9001', 'Certificato ISO 9001', 'ISO 9001 certificate', 'award', INDIGO],
    ['REACH_DECLARATION', 'Dichiarazione REACH', 'REACH declaration', 'flag', AMBER],
    ['CR_VI_TEST_REPORT', 'Rapporto di prova cromo VI', 'Chromium VI test report', 'alert', RED],
    ['AZO_TEST_REPORT', 'Rapporto di prova coloranti azoici', 'Azo dyes test report', 'alert', ORANGE],
    ['EN_1621_CERTIFICATE', 'Certificato di esame UE del tipo (EN 1621)', 'EU type-examination certificate (EN 1621)', 'shield', VIOLET],
    ['DECLARATION_OF_CONFORMITY', 'Dichiarazione di conformità UE', 'EU declaration of conformity', 'bookmark', PINK],
    ['CODE_OF_CONDUCT', 'Codice di condotta firmato', 'Signed code of conduct', 'heart', EMERALD],
    ['CARRIER_INSURANCE', 'Assicurazione del vettore', "Carrier's insurance", 'truck', BLUE],
    OTHER(),
  ],
  // B-PR-15 (production plan, schema wave 3/5; B-PR-21): why a work order was put on a plain production hold (WorkOrderHold of
  // kind PRODUCTION); quality holds keep HOLD, a customer's own pause is its HOLD ask.
  PRODUCTION_HOLD: [
    ['MATERIAL_MISSING', 'Materiale mancante', 'Material missing', 'package', AMBER],
    ['TECHNICAL_QUESTION', 'Domanda tecnica aperta', 'Open technical question', 'flag', BLUE],
    ['CAPACITY', 'Capacità', 'Capacity', 'clock', INDIGO],
    ['MACHINE', 'Macchina ferma', 'Machine stopped', 'alert', RED],
    ['PAYMENT', 'In attesa di pagamento', 'Waiting for payment', 'percent', VIOLET],
    // B-SA-049 (sales page plan R3, P7; 13-backend B6): a released change order holds its work in progress (HOLD, REWORK).
    ['CHANGE_ORDER', 'Modifica del modello in corso', 'Design change in progress', 'flag', INDIGO],
    OTHER(),
  ],
}

const reasonOf = ([code, labelIt, labelEn, icon, colour, needsDetail]: Row): StandardReason => Object.freeze({ code, labelIt, labelEn, icon, colour, needsDetail: needsDetail ?? false })

/** The ReasonCode lists' standard reasons, in tile order (the seed and the API give them in this order). */
export const BASE_REASONS: Readonly<Record<ReasonCodeList, readonly StandardReason[]>> = Object.freeze(
  Object.fromEntries(Object.entries(ROWS).map(([list, rows]) => [list, Object.freeze(rows.map(reasonOf))])) as Record<ReasonCodeList, readonly StandardReason[]>,
)

/**
 * Any list's standard reasons in tile order: the ReasonCode lists' above, the scan lists' W1 reasons (no icon or colour:
 * the floor's standard look per code; W2b: OTHER needs detail).
 */
export function standardReasonsOf(list: ReasonList): readonly StandardReason[] {
  if (list === 'SCRAP' || list === 'REWORK') {
    return W1_SCAN_REASONS.filter((reason) => reason.kind === list).map((reason) =>
      Object.freeze({ code: reason.code, labelIt: reason.label.it, labelEn: reason.label.en, icon: reason.icon ?? null, colour: reason.colour ?? null, needsDetail: reason.needsDetail ?? false }),
    )
  }
  return BASE_REASONS[list]
}

/** The standard reasons a list does not have yet (by code; a code the list has, active or not, is never added again). */
export function missingStandardReasons(list: ReasonList, codes: Iterable<string>): StandardReason[] {
  const have = new Set(codes)
  return standardReasonsOf(list).filter((reason) => !have.has(reason.code))
}
