import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { EntryRecord } from '../../../../../../../areas/compliance/register/record/EntryRecord'

export const generateMetadata = officeTitle('titles:office.compliance.registerEntry')

/** Compliance › PPE register › an entry (SCR-113; `?tab=`). */
export default async function EntryRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <EntryRecord entryId={decodeURIComponent(id)} />
    </Suspense>
  )
}
