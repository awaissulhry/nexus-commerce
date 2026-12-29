import { createElement } from 'react'
import { defineDesignScreen } from '../../../../../../lib/design/design-screen'
import { designDockedThread } from '../../../../../_shared/record-frame/fixtures'
import { basics, DOCUMENT } from '../../../../../admin/documents/looks/fixtures'
import { inShell, PREFIX, type Role } from '../../../../_demo/fixtures'
import { LOOK, NO_PRICES, PRESS } from '../../../desk/demo/fixtures'
import type { MailState } from '../../../desk/api'
import { beforeOf } from '../../../desk/model'
import { designScreen as recordScreen } from '../../fixtures'
import { InvoiceRecordView } from '../../view/InvoiceRecordView'
import { cameInOf, checkRows, happenedOf, type TaxOffice } from '../model'
import { FrontView, type FrontModel, type FrontWindow } from '../view/FrontView'

/**
 * One invoice with its paper in front, made-up data only: a draft that is right, one with something missing, one on its way, one that did
 * not go; after it went: sent and waiting, part paid with money to take off, the tax office's no, a company without a connection and one
 * outside Italy; the windows "Send it again…" (with and without a mailbox) and "Take this money off".
 */
interface FrontCase {
  readonly role: Role
  /** The case of the invoice's page it stands on. */
  readonly record: string
  readonly taxOffice: TaxOffice
  readonly front?: Partial<FrontModel>
  readonly mail?: MailState
  readonly noPrices?: boolean
}
const SENT: MailState = { contacts: LOOK.mail.contacts, problem: null, phone: '+39 000 0000000', maySend: true, sent: [{ id: 'm1', at: '2026-10-29T10:45:00.000Z', to: ['bianca@example.com'], status: 'SENT', by: 'Fiona Conti' }] }
const NO_BOX: MailState = { ...SENT, problem: 'NO_MAILBOX', maySend: false, sent: [] }

function modelOf(item: FrontCase): FrontModel | null {
  const record = recordScreen.cases.find((entry) => entry.id === item.record)!.model.record
  if (record.invoice.status !== 'ready') return null
  const invoice = record.invoice.value
  const draft = invoice.status === 'DRAFT'
  const mail = item.mail ?? SENT
  const look = { ...LOOK, taxOffice: item.taxOffice }
  return {
    prefix: PREFIX,
    can: record.can,
    invoice,
    paper: record.can.price ? { document: DOCUMENT, language: 'en', frame: { basics: basics({ logoFileId: null }), design: null } } : null,
    paperHidden: !record.can.price,
    checks: draft ? checkRows(invoice, record.checks?.value ?? null) : [],
    checksRead: record.checks?.value != null,
    theirPrices: [],
    look: draft ? look : null,
    before: draft ? beforeOf(look) : null,
    taxOffice: item.taxOffice,
    language: draft ? { version: 1, code: 'en' } : null,
    waiting: null,
    happened: draft ? [] : happenedOf(invoice, mail, record.sdi?.value ?? null, item.taxOffice, record.today),
    cameIn: cameInOf(record.related.value),
    related: record.related.value,
    mail,
    noPrices: item.noPrices ? NO_PRICES : null,
    link: null,
    busy: null,
    problem: null,
    window: null,
    mayRemoveMoney: record.can.recordPayments,
    mayRemind: record.can.recordPayments,
    ...item.front,
  }
}
function FrontDesign({ model: item }: { model: FrontCase }) {
  const record = recordScreen.cases.find((entry) => entry.id === item.record)!.model.record
  const value = record.invoice.status === 'ready' ? record.invoice.value : null
  const front = modelOf(item)
  const thread = value ? designDockedThread({ recordType: 'Invoice', record: value.number ?? value.docType, party: { name: value.party.legalName, role: 'customer' } }) : null
  const waiting = front?.waiting?.status === 'WAITING'
  return inShell(
    `/finance/invoices/${value?.id ?? 'x'}`,
    createElement(InvoiceRecordView, {
      model: { ...record, tab: null },
      thread,
      depth: { front: front ? createElement(FrontView, { model: front, actions: { onDebit: () => undefined, onNormalNow: () => undefined } }) : null, taxOffice: item.taxOffice, send: { run: () => undefined, busy: false, undo: waiting ? () => undefined : null } },
    }),
    item.role,
  )
}
const window = (value: FrontWindow): Partial<FrontModel> => ({ window: value })
const paid = () => {
  const record = recordScreen.cases.find((entry) => entry.id === 'money-paid')!.model.record
  return cameInOf(record.related.value)[0]!
}

export const designScreen = defineDesignScreen<FrontCase>({
  screen: 'SCR-081F',
  title: 'One invoice: the paper in front, everything about it beside it',
  view: FrontDesign,
  cases: [
    { id: 'draft', label: 'Finance · A draft that is right: "Invoice and send"', model: { role: 'finance', record: 'draft-ready', taxOffice: 'linked' } },
    { id: 'draft-price', label: 'Finance · The customer says another price: a yellow row, no stop', model: { role: 'finance', record: 'draft-ready', taxOffice: 'linked', front: { theirPrices: [{ lineId: 'l1', label: 'Demo gloves', theirs: '€ 85.00', ours: '€ 90.00' }] } } },
    { id: 'draft-price-unread', label: 'Finance · What the customer says it costs could not be asked', model: { role: 'finance', record: 'draft-ready', taxOffice: 'linked', front: { pricesUnread: true } } },
    { id: 'draft-stopped', label: 'Finance · Something is missing: each with the place that repairs it', model: { role: 'finance', record: 'draft-checks-fail', taxOffice: 'none' } },
    { id: 'draft-late', label: 'Finance · A collective draft past its last day: one press makes a normal invoice of today', model: { role: 'finance', record: 'draft-collective', taxOffice: 'linked', front: { checks: [{ key: 'ok', state: 'ok', words: { key: 'front.ok.party', from: 'finance-desk' }, fix: 'none' }, { key: 'late', state: 'stop', words: { key: 'check.COLLECTIVE_LATE', from: 'finance' }, fix: 'late' }] } } },
    { id: 'draft-reading', label: 'Finance · The checks are read', model: { role: 'finance', record: 'draft-checks-loading', taxOffice: 'linked' } },
    { id: 'draft-going', label: 'Finance · On its way: Undo in the band and in the notice', model: { role: 'finance', record: 'draft-ready', taxOffice: 'linked', front: { waiting: PRESS } } },
    { id: 'draft-not-gone', label: 'Finance · It did not go, with why', model: { role: 'finance', record: 'draft-ready', taxOffice: 'linked', front: { waiting: { ...PRESS, status: 'REFUSED', mayUndo: false, problems: [{ code: 'CHANGED', path: 'press/CHANGED', message: '' }] } } } },
    { id: 'draft-sales', label: 'Sales · A draft to read', model: { role: 'sales', record: 'sales-read-only', taxOffice: 'linked', front: { look: null, before: null } } },
    { id: 'sent', label: 'Finance · It went: what happened, the money, what may be wrong', model: { role: 'finance', record: 'delivered', taxOffice: 'linked' } },
    { id: 'paid', label: 'Finance · Money came in, "Take back…"', model: { role: 'finance', record: 'money-paid', taxOffice: 'linked' } },
    { id: 'overdue', label: 'Finance · The money is late', model: { role: 'finance', record: 'overdue', taxOffice: 'linked' } },
    { id: 'tax-no', label: 'Finance · The tax office said no', model: { role: 'finance', record: 'rejected', taxOffice: 'linked' } },
    { id: 'no-link', label: 'Finance · No connection to the tax office: no word of sending there', model: { role: 'finance', record: 'issued-not-sent', taxOffice: 'none' } },
    { id: 'abroad', label: 'Finance · A company outside Italy', model: { role: 'finance', record: 'issued-not-sent', taxOffice: null } },
    { id: 'not-mailed', label: 'Finance · Not sent to the customer yet', model: { role: 'finance', record: 'delivered', taxOffice: 'linked', mail: NO_BOX } },
    { id: 'again', label: 'Finance · "Send it again…"', model: { role: 'finance', record: 'delivered', taxOffice: 'linked', front: window({ kind: 'mail' }) } },
    { id: 'again-no-prices', label: 'Finance · "Send it again…" to a customer whose people see no prices', model: { role: 'finance', record: 'delivered', taxOffice: 'linked', mail: { ...SENT, contacts: [], problem: 'NO_PRICES', maySend: false }, front: window({ kind: 'mail' }), noPrices: true } },
    { id: 'again-no-box', label: 'Finance · "Send it again…" without a mailbox', model: { role: 'finance', record: 'delivered', taxOffice: 'linked', mail: NO_BOX, front: window({ kind: 'mail' }) } },
    { id: 'off', label: 'Finance · "Take this money off the invoice"', model: { role: 'finance', record: 'money-paid', taxOffice: 'linked', front: window({ kind: 'off', row: paid() }) } },
    { id: 'owner', label: 'Owner · The same page', model: { role: 'owner', record: 'owner', taxOffice: 'linked' } },
  ],
})
