'use client'

import { Banner } from '@/design-system/components'

/**
 * What went wrong with a verb ("Nothing was deleted. The family is still on Amazon · DE …"), above the grid, until a person closes it.
 * The server's sentence can be long: in the selection bar it pushed every button out of the page, and the strip under the sheet is
 * one line high.
 */
export function VerbProblem({ problem, onClose }: { problem: string | null; onClose: () => void }) {
  return problem ? <Banner tone="warning" onDismiss={onClose}>{problem}</Banner> : null
}
