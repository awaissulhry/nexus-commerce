import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../../shell/office/page-title'
import { DesignerPage } from '../../../../../../../../areas/admin/documents/looks/designer/DesignerPage'

export const generateMetadata = officeTitle('titles:office.admin.look')

/** Admin › Documents & numbering › the designer of a look of the papers. `?invoice=<id>`: the look of one draft invoice. */
export default async function Page({ params }: { params: Promise<{ lookId: string }> }) {
  const { lookId } = await params
  return (
    <Suspense>
      <DesignerPage lookId={decodeURIComponent(lookId)} />
    </Suspense>
  )
}
