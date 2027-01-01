'use client'

import { AlertCircle } from 'lucide-react'
import { ActionList, type ActionGroup } from '@nexus/ui/patterns/ActionList/index'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { useDsWords } from '../../../lib/i18n/ds-parts'
import { FirstRead, useFirstReads } from '../../../lib/stand-still/FirstRead'
import { useT } from '../../../lib/i18n/provider'
import type { TaskGroup, TaskRow } from '../model'
import { FootWaits } from '../FootWaits'

/**
 * "What waits for you" (design portal.frame › action-needed; COL-043): every request we make of the partner, in ONE model,
 * wherever it shows — Home here and the reminder e-mails read the same rows. A task: what to do, on
 * which record, the due (a Countdown when it is today or soon, overdue in words), who at the company asked; ONE verb in the
 * row: a request with no answer of its own is marked done in place with Undo; every other verb opens its record at the
 * request (a real link). A failed read is never drawn as an empty list.
 */

export interface TaskRowState extends TaskRow {
  /** Marked done here just now: the done words and, while the API offers it, Undo. */
  done?: { canUndo: boolean } | null
  /** Its verb or Undo runs now. */
  busy?: boolean
  /** Why its verb cannot act (a preview reads only), in words. */
  held?: string | null
}

export interface TasksViewModel {
  state: 'loading' | 'error' | 'ready'
  groups: readonly (Omit<TaskGroup, 'rows'> & { rows: readonly TaskRowState[] })[]
  /** The read's clock (the countdowns of a design case). */
  now?: number
}

export interface TasksViewProps {
  model: TasksViewModel
  onDone?: (row: TaskRowState) => void
  onUndo?: (row: TaskRowState) => void
  onRetry?: () => void
  /** The heading's level (Home: 2). */
  headingLevel?: 2 | 3
  /**
   * B-W2b-179: a Home that answers a request in a pop-up (the supplier's "Confirm" on a PO) gives that row's verb here; its
   * record then stays a real link to the request (⌘-click opens it in a new tab). Null: the row's own verb.
   */
  verbFor?: (row: TaskRowState) => { label: string; onRun: () => void; heldReason?: string | null; busy?: boolean } | null
  /**
   * F-PR-15 (06-tree B.4 P-HOME-waiting): a Home that shows only the first rows passes the way to every one of them ("All 9 waiting"
   * → Waiting for you); null or absent: the list is whole.
   */
  more?: { readonly href: string; readonly label: string } | null
}

export function TasksView({ model, onDone, onUndo, onRetry, headingLevel = 2, verbFor, more = null }: TasksViewProps) {
  const t = useT('portal')
  const ds = useDsWords()
  const H = `h${headingLevel}` as 'h2'
  // Asked again (Try again): what stands under them stays.
  const first = useFirstReads(model.state === 'loading')
  if (model.state === 'loading') {
    return (
      <section className="fw-ptasks" aria-busy="true" aria-label={t('tasks.title')}>
        <H className="fw-ptasks-title">{t('tasks.title')}</H>
        <div className="fw-ptasks-loading" role="status" aria-label={t('state.loading')}>
          {first ? <FirstRead /> : null}
          {first ? <FootWaits /> : null}
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} height={64} />
          ))}
        </div>
      </section>
    )
  }
  if (model.state === 'error') {
    return (
      <section className="fw-ptasks" aria-label={t('tasks.title')}>
        <H className="fw-ptasks-title">{t('tasks.title')}</H>
        <div className="fw-pstate" role="alert">
          <AlertCircle size={18} aria-hidden />
          <span>{t('tasks.failed')}</span>
          {onRetry ? <Button onClick={onRetry}>{t('state.retry')}</Button> : null}
        </div>
      </section>
    )
  }
  const groups: ActionGroup[] = model.groups.map((group) => ({
    id: group.kind,
    label: t(`tasks.kind.${group.kind}`),
    items: group.rows.map((row) => {
      const own = row.done ? null : (verbFor?.(row) ?? null)
      return {
      id: row.id,
      title: row.title,
      // The request's words already name the record ("Confirm order PO-…"): it is not said twice; with a verb of the page's, the record is the link.
      record: own ? (
        <a className="fw-ptask-record" href={row.href}>
          {row.record}
        </a>
      ) : row.title.includes(row.record) ? undefined : (
        <span className="fw-ptask-record">{row.record}</span>
      ),
      meta: row.askedBy ? t('tasks.askedBy', { name: row.askedBy }) : t('tasks.askedBySystem'),
      due: row.due,
      verb: own
        ? { label: own.label, kind: 'dialog' as const, onRun: own.onRun, heldReason: own.heldReason ?? row.held ?? null, busy: own.busy ?? false }
        : row.act === 'inline'
          ? { label: row.verb, kind: 'inline' as const, onRun: () => onDone?.(row), busy: row.busy && !row.done, heldReason: row.held ?? null }
          : { label: row.verb, kind: 'link' as const, href: row.href, heldReason: row.held ?? null },
      done: row.done ? { words: t('tasks.done'), ...(row.done.canUndo ? { onUndo: () => onUndo?.(row) } : {}), undoHeldReason: row.busy ? t('tasks.undoing') : null } : null,
      }
    }),
  }))
  return (
    <section className="fw-ptasks" aria-label={t('tasks.title')}>
      <H className="fw-ptasks-title">{t('tasks.title')}</H>
      <ActionList groups={groups} headingLevel={headingLevel === 2 ? 3 : 4} empty={t('tasks.empty')} labels={ds.actionList} countdownLabels={ds.countdown} now={model.now} />
      {/* F-PR-15 */}
      {more ? (
        <div>
          <Button asChild size="sm" variant="quiet">
            <a href={more.href}>{more.label}</a>
          </Button>
        </div>
      ) : null}
    </section>
  )
}
