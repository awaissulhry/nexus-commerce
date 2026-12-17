'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useCoalesced, useLive } from '../../_shared/hooks'
import { readProblem, withParams, writeProblem, type Phrase } from '../../_shared/model'
// N33: the rows and the filter bar, in the page's address (`?sdi=all`, `?f2=`).
import { SDI_INBOX_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { termOfAddress, valuesIn, withoutField } from '../../../../list-frame/filters/model'
import { dismissInboxItem, inboxFileLink, inboxTouched, listInbox, reopenInboxItem, type InboxItem, type InboxList } from './api'
import { inboxAbilitiesOf, statusOfInboxRows, type InboxRows } from './model'
import { SdiInboxSection } from './view/SdiInboxSection'

/**
 * B-W2b-GB02 — the SDI inbox's container on Finance › Payables: the address's company; reads the rows and the filter bar of the
 * address (GET /payables/sdi/inbox, 50 a page with Show more), dismisses one with the reason and reopens one (one write each, an Idempotency-Key and the item's
 * version), opens the kept file in a new tab (a presigned link). Live: a pickup, a delivery recorded or an inbox move reads it
 * again.
 */
export function SdiInbox() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const pathname = usePathname()
  const prefix = pathname.replace(/\/finance\/payables(\/.*)?$/, '')
  const can = useMemo(() => inboxAbilitiesOf(session.permissions), [session.permissions])
  const companyId = session.company?.id ?? null
  const router = useRouter()
  const params = useSearchParams()
  const f = termOfAddress(params, 'f2')
  // A state picked in the bar shows every delivery of that state.
  const rows: InboxRows = params.get('sdi') === 'all' || valuesIn(SDI_INBOX_FILTERS, f, 'state').length > 0 ? 'all' : 'open'
  const go = (next: Readonly<Record<string, string | null>>) => router.replace(`${pathname}${withParams(params.toString(), next)}`, { scroll: false })
  const [list, setList] = useState<{ value: InboxList | null; problem: string | null }>({ value: null, problem: null })
  const [dismissing, setDismissing] = useState<InboxItem | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<Phrase | null>(null)
  const [notice, setNotice] = useState<Phrase | null>(null)
  const [fileProblem, setFileProblem] = useState<string | null>(null)

  // An answer of filters that no longer stand is dropped.
  const readId = useRef(0)
  const read = useCallback(async () => {
    if (!can.view || !companyId) return
    const id = ++readId.current
    try {
      const value = await listInbox(api, { companyId, status: statusOfInboxRows(rows), f })
      if (id === readId.current) setList({ value, problem: null })
    } catch (error) {
      if (id === readId.current) setList({ value: null, problem: readProblem(error) })
    }
  }, [api, can.view, companyId, rows, f])
  const latestRead = useRef(read) // N33: a write that ends after a pick reads the filter of then, not of its click
  latestRead.current = read
  const more = async () => {
    const cursor = list.value?.nextCursor
    if (!companyId || !cursor) return
    const id = readId.current
    try {
      const page = await listInbox(api, { companyId, status: statusOfInboxRows(rows), f, cursor })
      if (id === readId.current) setList((current) => ({ value: { ...page, items: [...(current.value?.items ?? []), ...page.items] }, problem: null }))
    } catch (error) {
      if (id === readId.current) setList({ value: null, problem: readProblem(error) })
    }
  }
  useEffect(() => {
    // N33: "Show more" waits for the new filter's own first page.
    setList((current) => (current.value ? { ...current, value: { ...current.value, nextCursor: null } } : current))
    void read()
  }, [read])
  const reread = useCoalesced(() => void read(), 900)
  useLive((change) => (inboxTouched(change) ? reread() : undefined), () => reread(), can.view)

  const write = async (work: () => Promise<InboxItem>, done: Phrase) => {
    if (busy) return
    setBusy(true)
    setFailure(null)
    try {
      await work()
      setDismissing(null)
      setNotice(done)
      void latestRead.current()
    } catch (error) {
      const words = writeProblem(error)
      setFailure(words.params ? { key: words.key, params: words.params } : { key: words.key })
      if (words.reload) void latestRead.current()
    } finally {
      setBusy(false)
    }
  }

  return (
    <SdiInboxSection
      model={{ prefix, can, rows, filter: f, list, dismissing, reason, busy, writeProblem: failure, notice, fileProblem }}
      actions={{
        onRows: (next) => go({ sdi: next === 'all' ? 'all' : null, f2: withoutField(f, 'state') }),
        onFilter: (term) => go({ f2: term }),
        onMore: () => void more(),
        onDismiss: (item) => {
          setDismissing(item)
          setReason('')
          setFailure(null)
        },
        onReason: setReason,
        onConfirmDismiss: () => dismissing && void write(() => dismissInboxItem(api, dismissing, reason.trim(), newIdempotencyKey()), { key: 'notice.dismissed', params: { file: dismissing.fileName } }),
        onReopen: (item) => void write(() => reopenInboxItem(api, item, newIdempotencyKey()), { key: 'notice.reopened', params: { file: item.fileName } }),
        onOpenFile: (item) => {
          if (!item.xmlFileId) return
          setFileProblem(null)
          void inboxFileLink(api, item.xmlFileId)
            .then((url) => window.open(url, '_blank', 'noopener,noreferrer'))
            .catch((error) => setFileProblem(readProblem(error)))
        },
        onRetry: () => void read(),
        onDismissNotice: () => setNotice(null),
      }}
    />
  )
}
