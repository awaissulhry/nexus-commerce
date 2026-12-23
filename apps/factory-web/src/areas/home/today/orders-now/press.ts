import type { AttentionKind } from '@nexus/factory-domain/insights/attention'
import type { TodayItem } from '../model'

/** The word on a row's button (`today.orders.press.*`): the act of the page it opens, as that page says it. Every kind has one, so no row stands without its door. */
export type PressWord = 'REPORT' | 'WHO' | 'DAYS' | 'CERTIFICATE' | 'SERIOUS' | 'ANSWER' | 'DECIDE' | 'CHANGES' | 'READ' | 'SORT' | 'INVOICE' | 'REPAIR' | 'MAIL' | 'SIGN_IN' | 'PAPER' | 'INSPECT' | 'ASK_AGAIN' | 'REMIND' | 'TASK' | 'OPEN'

const BY_KIND: Readonly<Record<AttentionKind, PressWord>> = {
  ORDER_PROMISE: 'OPEN',
  WORK_ORDER_HELD: 'OPEN',
  LOT_HOLD: 'DECIDE',
  INVOICE_SDI: 'OPEN',
  QUOTE_APPROVAL: 'DECIDE',
  PO_PROPOSAL: 'DECIDE',
  PO_NOT_CONFIRMED: 'OPEN',
  SCAN_CORRECTION: 'DECIDE',
  SCAN_REFUSAL: 'DECIDE',
  INVOICE_TO_ISSUE: 'INVOICE',
  REGISTER_DUTY: 'OPEN',
  PRIVACY_DUTY: 'OPEN',
  STYLE_COMPLIANCE: 'OPEN',
  MAIL_TO_SORT: 'SORT',
  TASK_DUE: 'TASK',
  MENTION: 'READ',
  RULE_ALERT: 'OPEN',
  NCR_DECISION: 'DECIDE',
  PORTAL_ORDER_REQUEST: 'DECIDE',
  RETURN_REQUEST: 'ANSWER',
  ORDER_CHANGE_REQUEST: 'ANSWER',
  SUPPLIER_CHANGE: 'CHANGES',
  SUPPLIER_DOCUMENT: 'DECIDE',
  DELIVERY_ADDRESS: 'DECIDE',
  CHANGE_ORDER: 'DECIDE',
  SMV_CHANGE: 'DECIDE',
  PLAN_VERSION: 'DECIDE',
  APPROVAL_TASK: 'DECIDE',
  INQUIRY_WAITING: 'ANSWER',
  SHIPMENT_AT_RISK: 'OPEN',
  REMINDER: 'OPEN',
  WORK_ORDER_CHANGE: 'DECIDE',
  DESIGNER_WAITS: 'ANSWER',
  OUTSIDE_ASKS: 'ANSWER',
  FLOOR_ASK: 'ANSWER',
  MACHINE_BROKEN: 'REPAIR',
  MAIL_STOPPED: 'MAIL',
  ACCIDENT_REPORTED: 'READ',
  INAIL_DEADLINE: 'REPORT',
  HURT_REPORT: 'REPORT',
  LEFT_SIGN_IN_OPEN: 'SIGN_IN',
  PAPER_MISSING: 'PAPER',
  SUPPLIER_INVOICES: 'OPEN',
  FINAL_INSPECTION: 'INSPECT',
  REPAIR_TO_CHECK: 'INSPECT',
  RETURN_TO_INSPECT: 'INSPECT',
  GARMENT_ON_HOLD: 'DECIDE',
  YES_AGAIN: 'ASK_AGAIN',
  SUPPLIER_INVOICE_YES: 'DECIDE',
  CUSTOMER_LATE: 'REMIND',
  DATA_ASKED: 'ANSWER',
}

/** Where a row of one kind asks for different things, by what it says. */
const BY_STATE: Readonly<Record<string, PressWord>> = {
  'ACCIDENT_REPORTED.NOT_JUDGED': 'SERIOUS',
  'INAIL_DEADLINE.NOBODY': 'WHO',
  'INAIL_DEADLINE.NOT_NAMED': 'WHO',
  'INAIL_DEADLINE.NO_DAYS': 'DAYS',
  'INAIL_DEADLINE.CERTIFICATE': 'CERTIFICATE',
  'INAIL_DEADLINE.CERTIFICATE_AND_DAYS': 'DAYS',
  'INAIL_DEADLINE.NORMAL': 'ANSWER',
}

export const pressOf = (item: Pick<TodayItem, 'kind' | 'words'>): PressWord => BY_STATE[item.words.sentence.key] ?? BY_KIND[item.kind as AttentionKind] ?? 'OPEN'
