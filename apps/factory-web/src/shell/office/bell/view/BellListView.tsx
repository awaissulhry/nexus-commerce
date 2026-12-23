'use client'

import Link from 'next/link'
import { AlertTriangle, AtSign, CheckCheck, Eye, Info, UserRound } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button, Skeleton } from '@nexus/ui/primitives'
import { relativeTime } from '../../../../lib/i18n/ds-labels'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import type { NotificationCategory, NotificationRow } from '../../../../areas/home/notifications/model'
import { rowWords } from '../../../../areas/home/notifications/words'
import '../bell.css'

/**
 * The bell's small list: what is new for me, without leaving the page. A press opens the thing itself; "All read" marks everything and has
 * its Undo at the foot of the page; the whole page stays behind "All messages". Draws its model; fetches nothing.
 */
export interface BellListModel {
  readonly state: 'loading' | 'error' | 'ready'
  readonly rows: readonly NotificationRow[]
  readonly unread: number
  readonly now: number
  readonly busy: boolean
  readonly allHref: string
  readonly ringsHref: string
}
export interface BellListActions {
  readonly onOpen?: (row: NotificationRow) => void
  readonly onAllRead?: () => void
  readonly onRetry?: () => void
  /** A link of the list was pressed: the list closes. */
  readonly onLeave?: () => void
}

const ICON: Readonly<Record<NotificationCategory, typeof AtSign>> = { MENTION: AtSign, ASSIGNMENT: UserRound, APPROVAL: CheckCheck, ALERT: AlertTriangle, FOLLOWING: Eye, SYSTEM: Info }

export function BellListView({ model, actions }: { readonly model: BellListModel; readonly actions?: BellListActions }) {
  const t = useT('shell')
  const words = useT('home-notifications')
  const locale = useLocale()
  return (
    <div className="fw-bell">
      <header className="fw-bell-head">
        <h2>{t('bell.title')}</h2>
        {model.unread > 0 && (
          <Button size="sm" onClick={() => actions?.onAllRead?.()} heldReason={model.busy ? t('bell.busy') : null}>
            {t('bell.allRead')}
          </Button>
        )}
      </header>
      {model.state === 'loading' ? (
        <div className="fw-bell-body" aria-busy="true" aria-label={t('bell.reading')}>
          <Skeleton height={44} />
          <Skeleton height={44} />
          <Skeleton height={44} />
        </div>
      ) : model.state === 'error' ? (
        <div className="fw-bell-body">
          <Banner tone="warning" title={t('bell.failed')} action={<Button size="sm" onClick={() => actions?.onRetry?.()}>{t('bell.retry')}</Button>} />
        </div>
      ) : model.rows.length === 0 ? (
        <p className="fw-bell-none">{t('bell.none')}</p>
      ) : (
        <ul className="fw-bell-rows">
          {model.rows.map((row) => {
            const Icon = ICON[row.category]
            return (
              <li key={row.id}>
                <Link
                  href={row.href}
                  className={`fw-bell-row${row.read ? '' : ' is-new'}`}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || !actions?.onOpen) return
                    event.preventDefault()
                    actions.onOpen(row)
                  }}
                >
                  <Icon size={16} aria-hidden />
                  <span className="fw-bell-text">
                    <span className="fw-bell-words">{rowWords(row, words, locale)}</span>
                    <span className="fw-bell-when">{relativeTime(row.createdAt, model.now, locale)}</span>
                  </span>
                  {!row.read && (
                    <span className="fw-bell-dot">
                      <span className="nds-vh">{t('bell.new')}</span>
                    </span>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      <footer className="fw-bell-foot">
        <Link href={model.allHref} className="fw-bell-all" onClick={() => actions?.onLeave?.()}>
          {t('bell.all')}
        </Link>
        <Button size="sm" asChild>
          <Link href={model.ringsHref} onClick={() => actions?.onLeave?.()}>
            {t('bell.rings')}
          </Link>
        </Button>
      </footer>
    </div>
  )
}
