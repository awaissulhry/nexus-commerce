'use client'

import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { XCircle } from 'lucide-react'
import { z } from 'zod'
import { NOTE_MAX, NOTE_MIN } from '@nexus/factory-domain/insights/actions'
import { Banner, Field } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { formatDateTime } from '../../../../lib/i18n/format'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { writeProblem } from '../problems'

const rowSchema = z.object({ condition: z.string(), version: z.number(), verbs: z.array(z.string()), resolved: z.object({ by: z.string(), at: z.string(), note: z.string() }).nullable() })
type Row = z.infer<typeof rowSchema>
const rowPath = (quoteId: string) => `/home/today/rows/${encodeURIComponent(`QUOTE_ORDER_WAITS:${quoteId}`)}`

export interface NoOrder {
  /** Said already: who, when and why. */
  readonly said: string | null
  readonly button: ReactNode
  readonly window: ReactNode
}

/**
 * "No order comes of it…" beside "Make the order now": the customer said yes and wants no order any more. The yes stays on the quote, and the order
 * can still be made here; the row on Today goes, for everybody, with a note that stands in the quote's history. `waits`: what the order of this quote
 * waits for, for who may make it; null: nothing waits, or not for this reader (then nothing is asked).
 */
export function useNoOrder(api: ApiClient, quoteId: string, waits: string | null, onDone: () => void): NoOrder {
  const t = useT('sales')
  const locale = useLocale()
  const [row, setRow] = useState<Row | null>(null)
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const read = useCallback(() => api.get(rowPath(quoteId), { schema: rowSchema }), [api, quoteId])
  useEffect(() => {
    let here = true
    setRow(null)
    if (waits !== null) read().then((next) => here && setRow(next), () => undefined)
    return () => void (here = false)
  }, [read, waits])
  const words = note.trim()
  const send = async () => {
    if (busy || !row) return
    setBusy(true)
    setProblem(null)
    try {
      await api.post(`${rowPath(quoteId)}/resolve`, { body: { condition: row.condition, version: row.version, note: words }, schema: z.object({ resolved: z.boolean() }), idempotencyKey: newIdempotencyKey() })
      setOpen(false)
      setNote('')
      onDone()
    } catch (error) {
      setProblem(t(writeProblem(error).key))
    } finally {
      // What stands there now: this press, or what somebody else did meanwhile.
      await read().then(setRow, () => undefined)
      setBusy(false)
    }
  }
  if (waits === null || !row) return { said: null, button: null, window: null }
  return {
    said: row.resolved ? t('record.noOrder.said', { note: row.resolved.note, who: row.resolved.by, at: formatDateTime(row.resolved.at, { locale }) }) : null,
    button: row.verbs.includes('RESOLVE') ? (
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        {t('record.noOrder.press')}…
      </Button>
    ) : null,
    window: (
      <WindowShell open={open} onClose={() => (busy ? undefined : setOpen(false))} icon={XCircle} tone="orange" title={t('record.noOrder.press')} act={{ words: t('record.noOrder.press'), onAct: () => void send(), held: words.length < NOTE_MIN ? t('record.noOrder.held') : null, busy }}>
        <p className="fw-stop-lead">{t('record.noOrder.lead')}</p>
        <Field label={t('record.noOrder.why')} hint={t('record.noOrder.whyHint')}>
          <Textarea rows={3} maxLength={NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        {problem ? <Banner tone="danger" title={problem} /> : null}
      </WindowShell>
    ),
  }
}
