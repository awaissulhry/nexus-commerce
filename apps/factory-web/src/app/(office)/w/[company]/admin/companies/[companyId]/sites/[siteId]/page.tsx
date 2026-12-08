import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../../shell/office/page-title'
import { SiteRecord } from '../../../../../../../../../areas/admin/sites/SiteRecord'

export const generateMetadata = officeTitle('titles:office.admin.site')

/** Admin › Companies & sites › a company › a site (SCR-009; `?tab=structure|centres|calendars|devices`; the old `activity` opens Structure with the thread — B-TH-269). */
export default async function Page({ params }: { params: Promise<{ siteId: string }> }) {
  const { siteId } = await params
  return (
    <Suspense>
      <SiteRecord siteId={decodeURIComponent(siteId)} />
    </Suspense>
  )
}
