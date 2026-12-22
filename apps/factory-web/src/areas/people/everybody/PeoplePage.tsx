'use client'

import { useSearchParams } from 'next/navigation'
import { useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'
import { EmployeesPage } from '../employees/EmployeesPage'
import { EverybodyPage } from './EverybodyPage'
import { asksRegister, NS } from './model'
import { PeopleTabs } from './view/PeopleTabs'

/**
 * `/w/<company>/people/employees`: without a question it opens Everybody; with one of the staff register's questions (a filter, a view, a
 * team, an import) the register that answers it, so every old link and bookmark still opens what it always did.
 */
export function PeoplePage() {
  const params = useSearchParams()
  if (!asksRegister(params)) return <EverybodyPage />
  return (
    <>
      <PeopleTabsOver on={null} />
      <EmployeesPage />
    </>
  )
}

/** The tabs of People over a page that has its own content (By customer, the staff register). */
export function PeopleTabsOver({ on }: { readonly on: 'byCustomer' | null }) {
  const session = useOfficeSession()
  const held = new Set(session.permissions)
  if (!held.has('people.view') && !held.has('workers.view')) return null
  return (
    <WithMessages namespaces={[NS]}>
      <PeopleTabs on={on} prefix={companyPrefix(session.company?.code ?? '')} byCustomer={held.has('roles.assign')} />
    </WithMessages>
  )
}
