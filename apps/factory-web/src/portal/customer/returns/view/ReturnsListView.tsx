'use client'

import { RotateCcw } from 'lucide-react'
import { Card, EmptyState, PressableRow, ProgressBar } from '@nexus/ui/components'
import { RefPair } from '@nexus/ui/components/RefPair/index'
import { Button, Pill } from '@nexus/ui/primitives'
import { useDsWords } from '../../../../lib/i18n/ds-parts'
import { ReturnsGridView, type ReturnsGridViewProps } from '../../../../lib/returns-grid'
import { useReturnsWords } from '../../../../lib/returns-grid/words'
import type { ComplaintsRead } from '../api'
import { answerCell, complaintStateOfStatus, eightDProgress, stateTone, stateWords } from '../model'
import { RepairsSection, type RepairsSectionModel } from '../repair/RepairsSection'
import { useReturnWords } from '../words'
import { Loading, OfflineBanner, ReadFailed } from './parts'
import { FootWaits } from '../../../shell/FootWaits'
import '../returns.css'

/**
 * SCR-187 › Returns & claims (design portal.customer.returns; s4 N28): the customer's returns and claims as ONE sheet
 * (lib/returns-grid: tabs, Find, the rows typed in their cells, both amounts with the price right) — under it, unchanged, the
 * repairs as cards and, for the Quality role, sec:complaints "Complaints" with how far the investigation got and when we
 * answer. A person with no case at all reads the empty page's words and "New return or claim" in place of the sheet.
 */

export interface ReturnsListViewModel {
  /** The sheet as the page fills it. */
  sheet: Omit<ReturnsGridViewProps, 'door'>
  /** The person has no return or claim at all: the empty page's words in place of the sheet. */
  none: boolean
  /** "New return or claim" on the empty page waits: why (words), or null. */
  startHeld: string | null
  /** No connection: when what is shown was loaded. */
  offlineSince: string | null
  /** The Quality role's complaints (`hidden`: the person does not follow them). */
  complaints: { state: 'loading' | 'error' | 'ready' | 'hidden'; read: ComplaintsRead | null }
  /** B-W2b-342: the customer's repairs (hidden when there are none). */
  repairs: RepairsSectionModel
}

export interface ReturnsListActions {
  onStart?: () => void
  onOpenComplaint?: (id: string) => void
  onRetryComplaints?: () => void
  onOpenRepair?: (id: string) => void
  onRetryRepairs?: () => void
}

export function ReturnsListView({ model, actions }: { model: ReturnsListViewModel; actions?: ReturnsListActions }) {
  const { t } = useReturnWords()
  const sheet = useReturnsWords()
  return (
    <div className="fw-pret">
      {model.sheet.loading || model.repairs.state === 'loading' || model.complaints.state === 'loading' ? <FootWaits /> : null}
      <OfflineBanner since={model.offlineSince} />
      <section className="fw-pret-section" aria-label={t('list.cases')}>
        {model.none ? (
          <EmptyState
            icon={<RotateCcw size={24} aria-hidden />}
            title={t('list.empty')}
            description={t('list.emptyBody')}
            action={
              <Button size="sm" variant="primary" heldReason={model.startHeld} onClick={() => actions?.onStart?.()}>
                {sheet.t('head.new')}
              </Button>
            }
          />
        ) : (
          <ReturnsGridView door="portal" {...model.sheet} />
        )}
      </section>
      <RepairsSection model={model.repairs} onOpen={actions?.onOpenRepair} onRetry={actions?.onRetryRepairs} />
      <Complaints model={model} actions={actions} />
    </div>
  )
}

/** sec:complaints — the Quality role's complaints: hidden for anyone else; a failed read says so (never drawn as none). */
function Complaints({ model, actions }: { model: ReturnsListViewModel; actions?: ReturnsListActions }) {
  const words = useReturnWords()
  const { t, locale, date, day, at } = words
  const ds = useDsWords()
  const part = model.complaints
  if (part.state === 'hidden') return null
  const items = part.read?.items ?? []
  return (
    <section className="fw-pret-section" aria-labelledby="fw-pret-complaints">
      <h2 id="fw-pret-complaints" className="fw-pret-h2">
        {t('complaints.title')}
        {part.read ? <span className="fw-pret-h2-count">{items.length}</span> : null}
      </h2>
      <p className="fw-pret-hint">{t('complaints.hint')}</p>
      {part.state === 'loading' ? (
        <Loading rows={2} height={56} />
      ) : part.state === 'error' ? (
        <ReadFailed title={t('complaints.failed')} onRetry={actions?.onRetryComplaints} />
      ) : items.length === 0 ? (
        <p className="fw-pret-quiet">{t('complaints.empty')}</p>
      ) : (
        <Card className="fw-pret-complaints">
          {items.map((row) => {
            const progress = eightDProgress(row.stepReached)
            return (
              <PressableRow
                key={row.id}
                stacked
                label={
                  <span className="fw-pret-complaint-head">
                    <RefPair theirs={row.yourRef} ours={row.number} theirsLabel={t('ref.yours')} oursLabel={t('ref.ours')} size="sm" copy={false} labels={ds.refPair} />
                    <Pill tone={stateTone('COMPLAINT', complaintStateOfStatus(row.status))}>{stateWords(t, locale, 'COMPLAINT', complaintStateOfStatus(row.status), row.words)}</Pill>
                  </span>
                }
                description={t('complaints.open', { number: row.number })}
                onClick={() => actions?.onOpenComplaint?.(row.id)}
              >
                <span className="fw-pret-complaint-body">
                  <span className="fw-pret-subject">{row.subject}</span>
                  <span className="fw-pret-sub">{t('complaints.opened', { date: date(row.opened) })}</span>
                  <span className="fw-pret-step">
                    <span className="fw-pret-sub">{row.stepReached ? t('complaints.step', { step: row.stepReached[locale] }) : t('complaints.noStep')}</span>
                    {progress ? <ProgressBar value={Math.round((progress.done / progress.of) * 100)} ariaLabel={t('complaints.progress', { done: progress.done, of: progress.of })} /> : null}
                  </span>
                  <span className="fw-pret-sub">{answerCell(row, t, day, at)}</span>
                </span>
              </PressableRow>
            )
          })}
        </Card>
      )}
    </section>
  )
}
