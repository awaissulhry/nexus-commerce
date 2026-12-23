'use client'

import type { ReactNode } from 'react'
import { Banner, Card } from '@nexus/ui/components'
import { Skeleton } from '@nexus/ui/primitives'
import { EditModeBar } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import { NS } from '../model'

/** The frame of the two cards: what it is about, its fields, and "Save" while something is changed. */
export interface OwnCardProps {
  readonly id: 'cutoffs' | 'invoices' | 'leather'
  readonly ready: boolean
  readonly failed: boolean
  readonly note?: string | undefined
  /** What the save does besides, said before it: shown with the Save. */
  readonly before?: string | undefined
  readonly count: number
  readonly wrong: boolean
  readonly busy: boolean
  readonly saved: boolean
  readonly problem: string | null
  readonly onSave?: (() => void) | undefined
  readonly onDiscard?: (() => void) | undefined
  readonly children?: ReactNode
}

export function OwnCard({ id, ready, failed, note, before, count, wrong, busy, saved, problem, onSave, onDiscard, children }: OwnCardProps) {
  const t = useT(NS)
  return (
    <Card header={t(`own.${id}.title`)} description={t(`own.${id}.body`)} headingLevel={2} padded>
      <div className="fw-rul-own">
        {failed && <Banner tone="danger" title={t('own.failed')} />}
        {problem && <Banner tone="danger" title={t(problem)} />}
        {saved && <Banner tone="success" title={t('own.saved')} />}
        {note && <p>{note}</p>}
        {ready ? children : !failed && <Skeleton height={120} />}
        {count > 0 && before && <Banner tone="warning" title={before} />}
        {count > 0 && <EditModeBar count={count} message={t('own.unsaved', { count })} applyLabel={t('own.save')} busy={busy} saveShortcut applyHeldReason={wrong ? t('refused.other') : null} onDiscard={() => onDiscard?.()} onApply={() => onSave?.()} />}
      </div>
    </Card>
  )
}
