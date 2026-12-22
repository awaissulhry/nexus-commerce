'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useT } from '../../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../../lib/session/context'
import { useUndo } from '../../../../../lib/undo/use-undo'
import { WithMessages } from '../../../../../record-panels/i18n'
import { newIdempotencyKey } from '../../../../../lib/api/client'
import { problemKey } from '../../../shared/model'
import { draftInvoiceLook, dropInvoiceLook, getInvoicePaper, savePaperWords, type InvoicePaper } from '../api'
import { designerHref } from '../LooksSection'
import { InvoicePaperView } from './view/InvoicePaperView'

/**
 * The paper of a draft invoice on its page (`GET /invoicing/invoices/:id/paper`): "Look of this paper…" opens the designer with a look
 * for this invoice alone; one press gives it everybody's again, and one press takes that back. The words of the look's own columns are
 * typed here and saved by themselves. `onVersion`: each of these writes gives the invoice its next version.
 */
export function InvoicePaperCard(props: { invoiceId: string; version: number; prefix: string; onVersion: (version: number) => void }) {
  return (
    <WithMessages namespaces={['admin', 'admin-looks']}>
      <Card {...props} />
    </WithMessages>
  )
}

const SAVE_AFTER = 700

function Card({ invoiceId, version, prefix, onVersion }: { invoiceId: string; version: number; prefix: string; onVersion: (version: number) => void }) {
  const api = useOfficeApi()
  const router = useRouter()
  const t = useT('admin-looks')
  const { doneWithUndo } = useUndo()
  const [paper, setPaper] = useState<InvoicePaper | null>(null)
  const [words, setWords] = useState<InvoicePaper['paperWords']>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, setSaved] = useState<'saved' | 'saving' | 'failed'>('saved')
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** The version this card gave the invoice last: that change is its own, nothing to read again. */
  const own = useRef<number | null>(null)

  const load = useCallback(
    () =>
      getInvoicePaper(api, invoiceId).then(
        (said) => {
          setPaper(said)
          setWords(said.paperWords)
        },
        // The invoice page works without its paper's look.
        () => setPaper(null),
      ),
    [api, invoiceId],
  )
  // The lines may have changed with the invoice: its words are read again, not while they are typed.
  useEffect(() => {
    if (own.current !== version && !timer.current) void load()
  }, [load, version])

  const onWords = (column: string, line: string, said: string) => {
    const next = { ...words, [column]: { ...words[column], [line]: said } }
    setWords(next)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      setSaved('saving')
      savePaperWords(api, invoiceId, next).then(
        (now) => {
          own.current = now
          setSaved('saved')
          onVersion(now)
        },
        () => setSaved('failed'),
      )
    }, SAVE_AFTER)
  }

  const act = (name: string, work: () => Promise<void>) => {
    setBusy(name)
    setProblem(null)
    void work()
      .catch((error: unknown) => setProblem(problemKey(error)))
      .finally(() => setBusy(null))
  }

  if (!paper) return null
  return (
    <InvoicePaperView
      model={{ paper, words, busy, problem, saved }}
      actions={{
        onWords,
        onLook: () =>
          act('open', async () => {
            const lookId = await draftInvoiceLook(api, invoiceId)
            router.push(designerHref(prefix, lookId, `?invoice=${encodeURIComponent(invoiceId)}`))
          }),
        onDrop: () =>
          act('drop', async () => {
            const before = paper.lookId
            onVersion(await dropInvoiceLook(api, invoiceId, null, newIdempotencyKey()))
            await load()
            doneWithUndo({
              message: t('invoice.dropped'),
              undo: async (key) => {
                onVersion(await dropInvoiceLook(api, invoiceId, before, key))
              },
              onAnswer: () => void load(),
            })
          }),
      }}
    />
  )
}
