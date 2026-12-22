'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { fetchNotifications, markRead, markTabRead, undoTabRead } from '../../../areas/home/notifications/api'
import { NOTIFICATIONS_CHANGED, rowsOf, type NotificationList, type NotificationRow } from '../../../areas/home/notifications/model'
import { OFFICE_PAGES } from '../../nav/office-nav'
import { BellListView } from './view/BellListView'

/** How many stand in the small list; the others are on the page. */
const SHOWN = 8

export interface BellListProps {
  readonly api: ApiClient
  /** `/w/<company>` */
  readonly prefix: string
  readonly onClose: () => void
}

/**
 * The bell's list, read when it opens: the newest notifications still to look at (GET /notifications). A press marks the row read and opens
 * its record; "All read" is one command whose Undo takes back exactly what that press marked. The page and the bell are told of each change.
 */
export function BellList(props: BellListProps) {
  return (
    <WithMessages namespaces={['home-notifications']}>
      <List {...props} />
    </WithMessages>
  )
}

const changed = () => window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))

function List({ api, prefix, onClose }: BellListProps) {
  const t = useT('shell')
  const router = useRouter()
  const { doneWithUndo } = useUndo()
  const [answer, setAnswer] = useState<NotificationList | 'loading' | 'error'>('loading')
  const [now, setNow] = useState(() => Date.now())
  const [busy, setBusy] = useState(false)
  const read = useCallback(async () => {
    try {
      setAnswer(await fetchNotifications(api, { tab: 'ALL', state: 'OPEN', limit: SHOWN }))
      setNow(Date.now())
    } catch {
      setAnswer('error')
    }
  }, [api])
  useEffect(() => void read(), [read])

  const list = typeof answer === 'string' ? null : answer
  const rows = useMemo(() => (list ? rowsOf(list.items, prefix, OFFICE_PAGES) : []), [list, prefix])

  const open = (row: NotificationRow) => {
    // Read on the way; a failure never stops the opening.
    if (!row.read) void markRead(api, row.group.ids.length > 0 ? row.group.ids : [row.id]).then(changed, () => undefined)
    onClose()
    router.push(row.href)
  }
  const allRead = async () => {
    if (busy) return
    setBusy(true)
    try {
      const press = await markTabRead(api, 'ALL')
      changed()
      onClose()
      doneWithUndo({
        message: t('bell.allReadSaid', { count: press.changed }),
        undo: async (key) => void (await undoTabRead(api, press.at, key ?? newIdempotencyKey())),
        undone: t('bell.unreadAgain'),
        onAnswer: changed,
      })
    } catch {
      setAnswer('error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <BellListView
      model={{ state: typeof answer === 'string' ? answer : 'ready', rows, unread: list?.counts.unread ?? 0, now, busy, allHref: `${prefix}/home/notifications`, ringsHref: `${prefix}/home/notifications?show=preferences` }}
      actions={{
        onOpen: open,
        onAllRead: () => void allRead(),
        onRetry: () => {
          setAnswer('loading')
          void read()
        },
        onLeave: onClose,
      }}
    />
  )
}
