'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import { orWithout } from '../../../../../lib/api/unread'
import { listFiles } from '../../../../../record-panels/api'
import { useApprovals } from '../../../../../record-panels/approvals/use-approvals'
import { ApprovalsWindow } from '../../../../../record-panels/approvals/view/ApprovalsWindow'
import { useFlowWords } from '../flow-words'
import type { ProofLine } from './model'

/**
 * owr-s3-asks (N14 item 7) — the ONE "Ask a partner to approve" window (record-panels/approvals: the list with Withdraw, the question, the
 * files, by mail or by a link given once), opened on the made-to-measure line. With nothing asked on the line yet, its question opens at
 * once. The files offered: the order's and the line's own.
 */
type Files = Awaited<ReturnType<typeof listFiles>>['files']

export function ProofAskWindow({ api, orderId, line, number, party, onClose }: { readonly api: ApiClient; readonly orderId: string; readonly line: ProofLine; readonly number: string; readonly party: { readonly name: string; readonly emails: readonly string[] } | null; readonly onClose: () => void }) {
  const f = useFlowWords()
  const record = useMemo(() => ({ type: 'SalesOrderLine', id: line.id }), [line.id])
  const [files, setFiles] = useState<Files | null>(null)
  const [unread, setUnread] = useState(false)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    const read = (key: { type: string; id: string }): Promise<Files> => orWithout(listFiles(api, key, abort.signal).then((answer) => answer.files), [])
    setUnread(false)
    void Promise.all([read({ type: 'SalesOrder', id: orderId }), read(record)]).then(
      (lists) => !abort.signal.aborted && setFiles(lists.flat()),
      () => !abort.signal.aborted && setUnread(true),
    )
    return () => abort.abort()
  }, [api, orderId, record, again])
  const title = `${number} · ${f('proof.line', { seq: line.seq })}`
  const { model, actions } = useApprovals({ api, record, title, can: { view: true, ask: true }, files, filesUnread: unread, onFilesRetry: () => setAgain((times) => times + 1), party })
  // Nothing asked on this line yet: the question at once (the docked thread's own rule).
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current || model?.read.status !== 'ready') return
    opened.current = true
    if (model.read.requests.length === 0 && model.read.held === null) actions.onAsk?.(true)
  }, [model, actions])
  return <ApprovalsWindow model={model} actions={actions} record={title} onClose={onClose} />
}
