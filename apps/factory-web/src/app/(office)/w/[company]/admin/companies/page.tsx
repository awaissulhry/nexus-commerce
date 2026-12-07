import { Suspense } from 'react'
import { officeTitle } from '../../../../../../shell/office/page-title'
import { CompaniesPage } from '../../../../../../areas/admin/companies/CompaniesPage'

export const generateMetadata = officeTitle('shell:nav.admin.companies')

/** Admin › Companies & sites (SCR-008; areas/admin/nav.ts, companies.view). The company layout draws the Office shell. */
export default function Page() {
  return (
    <Suspense>
      <CompaniesPage />
    </Suspense>
  )
}
