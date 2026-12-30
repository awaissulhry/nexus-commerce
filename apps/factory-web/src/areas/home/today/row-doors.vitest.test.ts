import { describe, expect, it } from 'vitest'
import { ATTENTION_KINDS, KIND_RULES, type AttentionKind } from '@nexus/factory-domain/insights/attention'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { findAreaNavPlace } from '@nexus/ui/patterns/shell/index'
import { permissionCheck } from '../../../lib/session/session'
import { officeNavFor } from '../../../shell/nav/office-nav'
import { queueItem } from './links'
import type { TodayItem } from './model'

/**
 * A row of Today opens where THIS person can do it. For every role and every kind of row they get: the page it opens is a page of their own
 * menu (a record stands under its list's row), never the panels of a record and never a page that says "you may not".
 */
const RECORD: Readonly<Partial<Record<AttentionKind, string>>> = {
  ORDER_PROMISE: 'SalesOrder', WORK_ORDER_HELD: 'WorkOrder', LOT_HOLD: 'Lot', INVOICE_SDI: 'Invoice', QUOTE_APPROVAL: 'Quote', PO_PROPOSAL: 'PurchaseOrder', PO_NOT_CONFIRMED: 'PurchaseOrder',
  SCAN_CORRECTION: 'ScanCorrectionRequest', SCAN_REFUSAL: 'FloorScanRefusal', INVOICE_TO_ISSUE: 'Party', REGISTER_DUTY: 'PpeRegisterEntry', PRIVACY_DUTY: 'Company', STYLE_COMPLIANCE: 'Style', MAIL_TO_SORT: 'InboundEmail',
  NCR_DECISION: 'Nonconformance', PORTAL_ORDER_REQUEST: 'PortalOrderRequest', QUOTE_ORDER_WAITS: 'Quote', RETURN_REQUEST: 'ReturnAuthorisation', ORDER_CHANGE_REQUEST: 'SalesOrder', SUPPLIER_CHANGE: 'Party', SUPPLIER_DOCUMENT: 'Party', DELIVERY_ADDRESS: 'Party', CHANGE_ORDER: 'ChangeOrder',
  SMV_CHANGE: 'OperationTimeVersion', PLAN_VERSION: 'InspectionPlan', APPROVAL_TASK: 'ApprovalTask', INQUIRY_WAITING: 'Inquiry', SHIPMENT_AT_RISK: 'Shipment', WORK_ORDER_CHANGE: 'WorkOrder', DESIGNER_WAITS: 'SalesOrder',
  PRODUCT_PROTECTION: 'Company', SAID_ALONE: 'Company', SUPPLIER_INVOICES: 'Company', SELF_INVOICE_DUE: 'SupplierInvoice', SUPPLIER_INVOICE_YES: 'SupplierInvoice', RECEIPT_STOPPED: 'GoodsReceipt', CUSTOMER_LATE: 'Invoice', FLOOR_ASK: 'SalesOrder', MACHINE_BROKEN: 'MaintenanceRequest', MAIL_STOPPED: 'Mailbox', OWNER_UNREACHED: 'User', ACCIDENT_REPORTED: 'Incident', INAIL_DEADLINE: 'Incident', HURT_REPORT: 'HelpCall', LEFT_SIGN_IN_OPEN: 'Employee', PAPER_MISSING: 'Style', FINAL_INSPECTION: 'WorkOrder', REPAIR_TO_CHECK: 'RepairOrder', OUTSIDE_ASKS: 'Party', RETURN_TO_INSPECT: 'ReturnAuthorisation', GARMENT_ON_HOLD: 'Item', DATA_ASKED: 'Company', RETURN_TURN: 'ReturnAuthorisation', NOTE_MISSING: 'Shipment', REPAIR_TURN: 'RepairOrder',
}
/** Rows about any record: a task, a mention, a rule's alert, a reminder and a yes to ask again open their own thing. */
const ANY: readonly AttentionKind[] = ['TASK_DUE', 'MENTION', 'RULE_ALERT', 'REMINDER', 'YES_AGAIN']
const rowOf = (kind: AttentionKind, right: string, record = RECORD[kind]!): TodayItem =>
  ({ key: `${kind}:1`, kind, state: 'X', decide: KIND_RULES[kind].decide, category: KIND_RULES[kind].category, severity: 'HIGH', record: { type: record, id: 'r1', label: 'SEED-1' }, companyId: 'c1', siteId: 's1', words: { sentence: { key: `${kind}.X`, params: {} }, why: { key: `why.${kind}.${right.replaceAll('.', '_')}`, params: {} }, blocks: null } }) as unknown as TodayItem
const hrefOf = (row: TodayItem) => queueItem(row, '/w/A').href.replace('/w/A', '')

describe('a row of Today opens where its person can do it', () => {
  it('products that wait for an answer open their own list: nobody spoke about them, or somebody said no without a reason', () => {
    const at = (state: string) => decodeURIComponent(hrefOf({ ...rowOf('PRODUCT_PROTECTION', 'product.styles.manage'), state }))
    expect([at('OPEN'), at('OF_COMPANY'), at('SAID_NO'), at('SAID_NO_OF_COMPANY')]).toEqual(['/products/styles?f=ppe:NOT_SAID', '/products/styles?f=ppe:NOT_SAID;company:r1', '/products/styles?f=ppe:NO_CAN_PROTECT', '/products/styles?f=ppe:NO_CAN_PROTECT;company:r1'])
  })

  it('each kind is either about one kind of record or about any', () => {
    expect(ATTENTION_KINDS.filter((kind) => !RECORD[kind] && !ANY.includes(kind))).toEqual([])
  })

  it('for every role: a page of their own menu', () => {
    const ends: string[] = []
    for (const role of ROLE_TEMPLATES.filter((entry) => entry.audience === 'office')) {
      const can = permissionCheck([...(role.permissions as readonly string[])])
      const nav = officeNavFor(can)
      for (const kind of ATTENTION_KINDS) {
        const right = KIND_RULES[kind].act.find((entry) => can(entry))
        if (!RECORD[kind] || !right || !can(KIND_RULES[kind].view)) continue
        const path = hrefOf(rowOf(kind, right)).split('?')[0]!
        if (path.startsWith('/records/') || !findAreaNavPlace(nav, path)?.item) ends.push(`${role.key}: ${kind} -> ${path}`)
      }
    }
    expect(ends).toEqual([])
  })

  it('a lot is released at its tests, a product\'s papers stand on its Compliance tab, a refused scan has its window', () => {
    expect(hrefOf(rowOf('LOT_HOLD', 'quality.lots.release'))).toBe('/compliance/tests/r1?tab=release')
    expect(hrefOf(rowOf('STYLE_COMPLIANCE', 'compliance.certificates.manage'))).toBe('/products/styles/r1?tab=compliance')
    expect(hrefOf(rowOf('SCAN_REFUSAL', 'production.scan.correct'))).toBe('/production/labour?refused=r1')
  })

  it('a yes that made no order: its quote, where the order is made; several of one customer: the list of them on that customer', () => {
    expect(hrefOf(rowOf('QUOTE_ORDER_WAITS', 'orders.manage'))).toBe('/sales/quotes/r1')
    expect(hrefOf(rowOf('QUOTE_ORDER_WAITS', 'orders.manage', 'Party'))).toBe('/sales/customers/r1?tab=quotes&group=ORDER_WAITS')
  })

  it('what a changed product asks of its certificate opens there, where one press answers it; a missing one still opens the window that adds it', () => {
    const row = rowOf('PAPER_MISSING', 'compliance.certificates.manage', 'Certificate')
    const asks = (key: string) => hrefOf({ ...row, words: { ...row.words, sentence: { ...row.words.sentence, key } } })
    expect(asks('PAPER_MISSING.CERTIFICATE_CHECK')).toBe('/compliance/certificates/r1?tab=renewals')
    expect(asks('PAPER_MISSING.CERTIFICATE')).toBe('/compliance/certificates?new=1')
  })

  it('a question from outside: their own page is a chat beside Today, an order of ours to them is its page', () => {
    expect(hrefOf(rowOf('OUTSIDE_ASKS', 'accounting.export'))).toBe('/home/today?chat=Party%3Ar1')
    expect(hrefOf(rowOf('OUTSIDE_ASKS', 'purchasing.send', 'PurchaseOrder'))).toBe('/purchasing/orders/r1')
    expect(hrefOf(rowOf('OUTSIDE_ASKS', 'purchasing.send', 'SubcontractOrder')).startsWith('/records/')).toBe(false)
  })

  it('a broken machine: the repairs for who repairs, the report for who only sorts them, the calls for a call', () => {
    expect(hrefOf(rowOf('MACHINE_BROKEN', 'plant.jobs.work'))).toBe('/plant/requests')
    expect(hrefOf(rowOf('MACHINE_BROKEN', 'plant.requests.triage'))).toBe('/plant/requests?open=r1')
    expect(hrefOf(rowOf('MACHINE_BROKEN', 'plant.requests.triage', 'HelpCall'))).toBe('/production/calls')
  })

  it('"Ask again…" for the credit of an order: the window that checks it is open on arrival; every other request opens its own page', () => {
    const again = (state: string, record: string) => hrefOf({ ...rowOf('YES_AGAIN', 'approvals.request', record), state } as TodayItem)
    expect(again('CREDIT_OVERRIDE', 'SalesOrder')).toBe('/sales/orders/r1?credit=again')
    expect(again('SALES_ORDER', 'SalesOrder')).toBe('/sales/orders/r1')
    expect(again('PURCHASE_ORDER', 'PurchaseOrder')).toBe('/purchasing/orders/r1')
  })

  it('what people asked about their own data opens the list where it is answered; the paperwork of the company its own page', () => {
    expect(hrefOf(rowOf('DATA_ASKED', 'privacy.requests.manage'))).toBe('/admin/privacy?company=r1&view=requests')
    expect(hrefOf(rowOf('PRIVACY_DUTY', 'privacy.manage'))).toBe('/admin/privacy?company=r1')
  })
})
