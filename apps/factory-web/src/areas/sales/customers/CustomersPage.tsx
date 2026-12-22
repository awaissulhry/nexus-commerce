'use client'

import { LAST_MESSAGE_NS } from '../../../lib/last-message-cell/view/LastMessageCell'
import { WithMessages } from '../../../record-panels/i18n'
import { PartiesList } from '../../parties/_shared/PartiesList'
import { CustomersImport } from './import/CustomersImport'
import { CUSTOMERS_LIST_NS, WORK_WORDS } from './list/model'
import { useCustomersDepth } from './list/use-customers-depth'
import { CUSTOMER_MONEY_NAMESPACE } from './money/model'
import { NewBrand } from './new-brand/NewBrand'

/**
 * `/w/<company>/sales/customers` (SCR-032): the shared parties list seen from Sales, with the band's Import (B-W2a-49;
 * design pop:customers.import — the customers and suppliers importer, upload → dry run → apply): after an import wrote
 * something the list is read again. B-W2a-81: the Overdue column (price grain, receivables.view) from one read of who owes
 * late in the company. F-CL-102 (customers list plan §1): the customers' own parts — the Customer cell, New messages, the
 * identity columns hidden at first, the phone card (list/use-customers-depth.tsx). F-CL-104: the bar's Add task to N customers… and
 * Set production supervisor for N…, the row's doors; their windows mount beside the list. F-CL-201…203: the band in the head row,
 * where each customer's work stands, Most urgent first (Sort ▾) and the band's door in the address (orders.view). The New button (and
 * `?new=1`: the search, All settings, Users) opens "New brand": the brand, the person who orders and their login in one window.
 */
export function CustomersPage() {
  return (
    <WithMessages namespaces={[CUSTOMER_MONEY_NAMESPACE, CUSTOMERS_LIST_NS, LAST_MESSAGE_NS, 'records', ...WORK_WORDS]}>
      <Customers />
    </WithMessages>
  )
}

function Customers() {
  const { depth, windows, sort, workTerm, bar } = useCustomersDepth()
  return (
    <>
      {/* owr-s2-32 step 1 (look C-O8): square row tick boxes — N19 (2026-12-17): one rule for the whole Factory (shell/base.css). */}
      <PartiesList newWindow={(window) => <NewBrand {...window} />} side="customers" depth={depth} sort={sort} workTerm={workTerm} bar={bar} headActions={(reload) => <CustomersImport onApplied={reload} />} />
      {windows}
    </>
  )
}
