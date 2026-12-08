import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { CompanyRecord } from '../../../../../../../areas/admin/companies/CompanyRecord'

export const generateMetadata = officeTitle('titles:office.admin.company')

/** Admin › Companies & sites › a company (SCR-008 Company record; `?tab=legal|sites|defaults|calendars`; the old `activity` opens Legal & tax with the thread — B-TH-269). */
export default async function Page({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params
  return (
    <Suspense>
      <CompanyRecord companyId={decodeURIComponent(companyId)} />
    </Suspense>
  )
}
