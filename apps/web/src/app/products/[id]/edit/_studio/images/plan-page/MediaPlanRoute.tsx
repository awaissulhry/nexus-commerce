'use client'

import { useEffect, useState, type ReactNode } from 'react'

import { Banner } from '@/design-system/components'
import { Button, Skeleton } from '@/design-system/primitives'

import { MASTER_SCOPE } from '../../types'
import { useStudioScope } from '../../contracts'
import { isSwitched } from './model'
import { MediaPlanPage } from './MediaPlanPage'
import { SwitchPanel } from './SwitchPanel'
import { useMediaPlan } from './useMediaPlan'
import styles from './planPage.module.css'

/**
 * The Images tab. Every product uses the photo plan (2026-12-24). One that is not on it yet — made after all products were
 * moved — starts by itself when nothing has to be read first; else the preview says what will be where, above the older tools.
 */
export function MediaPlanRoute({ productId, fallback }: { productId: string; fallback(header?: ReactNode): ReactNode }) {
  const plan = useMediaPlan(productId)
  const { scope } = useStudioScope()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (plan.state.status !== 'loading') { setSlow(false); return }
    const timer = window.setTimeout(() => setSlow(true), 4000)
    return () => window.clearTimeout(timer)
  }, [plan.state.status])

  if (plan.state.status === 'loading') return <div className={styles.state} aria-busy="true" aria-label="Loading the photos">
    <div className={styles.stateColumns} aria-hidden>
      <div>{Array.from({ length: 7 }, (_, i) => <Skeleton key={i} height={36} />)}</div>
      <div>{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} height={88} />)}</div>
      <div>{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} height={120} />)}</div>
    </div>
    {slow && <span>Still loading the photos… <Button size="sm" variant="ghost" onClick={() => void plan.reload()}>Try again</Button></span>}
  </div>
  if (plan.state.status === 'error') return <div className={styles.switch}><Banner tone="danger" title="The photos could not be loaded" action={<Button size="sm" variant="secondary" onClick={() => void plan.reload()}>Try again</Button>}>{plan.state.message}</Banner></div>
  const read = plan.state.read
  if (isSwitched(read)) return <MediaPlanPage read={read} plan={plan} />
  if (scope !== MASTER_SCOPE) return <>
    <div className={styles.switch}><Banner tone="neutral">This product is not on the new photo page yet. Choose “Shared product” in Editing above to start it.</Banner></div>
    {fallback()}
  </>
  // The preview sits INSIDE the older tab's scroll area: above it, a tall preview would squeeze the gallery to nothing.
  return <>{fallback(<SwitchPanel productId={productId} onSwitched={() => void plan.reload()} />)}</>
}
