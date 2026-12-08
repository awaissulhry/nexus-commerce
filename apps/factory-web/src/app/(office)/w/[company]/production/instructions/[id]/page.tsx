import { Suspense } from 'react'
import { officeTitle } from '../../../../../../../shell/office/page-title'
import { InstructionRecord } from '../../../../../../../areas/production/instructions/record/InstructionRecord'

export const generateMetadata = officeTitle('titles:office.production.workInstruction')

/** Production › Work instructions › an instruction (SCR-285; `?tab=steps|media|versions|acks&version=&compare=&approve=1`). */
export default async function WorkInstructionRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return (
    <Suspense>
      <InstructionRecord instructionId={decodeURIComponent(id)} />
    </Suspense>
  )
}
