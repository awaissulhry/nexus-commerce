import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { NcrRecord } from '../../../../../../../areas/quality/ncr/record/NcrRecord'

export const generateMetadata = officeTitle('titles:office.quality.nonconformance')

/** Quality › Nonconformances › an NCR (SCR-145; `?tab=problem|containment|disposition|cost|linked`; the old `activity` opens Problem & evidence with the thread — B-TH-266). */
export default async function NcrRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <NcrRecord ncrId={decodeURIComponent(id)} />
    </Suspense>
  )
}
