import { officeTitle } from '../../../../../../../shell/office/page-title'
import { Suspense } from 'react'
import { JudgementCopy } from '../../../../../../../areas/plant/health/copy/JudgementCopy'

export const generateMetadata = officeTitle('titles:office.plant.judgementCopy')

/** Plant › Health & safety › Health surveillance › a judgement's copy (a new tab; each opening is recorded). */
export default function JudgementCopyRoute() {
  return (
    <Suspense>
      <JudgementCopy />
    </Suspense>
  )
}
