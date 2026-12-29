'use client'

import { useState, type ReactElement } from 'react'
import { Ban, Send } from 'lucide-react'
import { Banner, Field, useToast } from '@nexus/ui/components'
import { newIdempotencyKey } from '../../../lib/api/client'
import { Textarea } from '../../../lib/i18n/ds-parts'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi } from '../../../lib/session/context'
import { WindowShell } from '../../../lib/window-shell/view/WindowShell'
import { WithMessages } from '../../../record-panels/i18n'
import { askCredit, CREDIT_ASKED, type CreditAsked } from '../shipments/api'
import { inOwn, LEAVING_NS, numbers, stoppedOf, stoppedWords, WHY, whyHeld } from './model'
import '../pack-window/pack-window.css'

/**
 * Goods over the credit limit, and somebody said no to them: who and why, and "Ask again" with a word to who decides. "It left" opens it, and
 * asks nobody by itself. What nothing holds any more says so: then it may leave.
 *
 *   const again = useAskAgain() · again.ask([{ id, number, customer, no }]) · {again.window}
 */
export interface SaidNo {
  readonly id: string
  readonly number: string
  readonly customer?: string | undefined
  readonly no: { readonly en: string; readonly it: string }
}

export function useAskAgain(/** The window is closed: whoever opened it reads again. */ onEnd?: () => void): { readonly ask: (rows: readonly SaidNo[]) => void; readonly window: ReactElement | null } {
  const [rows, setRows] = useState<readonly SaidNo[]>([])
  return {
    ask: (next) => (next.length > 0 ? setRows(next) : undefined),
    window:
      rows.length > 0 ? (
        <WithMessages namespaces={[LEAVING_NS]}>
          <AskAgainWindow key={rows.map((row) => row.id).join()} rows={rows} onClose={() => { setRows([]); onEnd?.() }} />
        </WithMessages>
      ) : null,
  }
}

function AskAgainWindow({ rows, onClose }: { readonly rows: readonly SaidNo[]; readonly onClose: () => void }): ReactElement {
  const api = useOfficeApi()
  const t = useT(LEAVING_NS)
  const locale = useLocale()
  const { toast } = useToast()
  /** Those that are still to be asked: one whose question got through is not asked twice. */
  const [open, setOpen] = useState(rows)
  const [word, setWord] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const go = async () => {
    setBusy(true)
    setProblem(null)
    const answers: { readonly row: SaidNo; readonly answer: CreditAsked }[] = []
    let failed: unknown = null
    for (const row of open)
      try {
        answers.push({ row, answer: await askCredit(api, row.id, word.trim(), newIdempotencyKey()) })
      } catch (error) {
        failed ??= error
      }
    setBusy(false)
    for (const answer of CREDIT_ASKED) {
      const those = answers.filter((one) => one.answer === answer).map((one) => one.row)
      if (those.length > 0) toast(t(`again.done.${answer}`, { count: those.length, numbers: numbers(those) }), 'success')
    }
    if (failed === null) return onClose()
    setOpen((now) => now.filter((row) => !answers.some((one) => one.row.id === row.id)))
    setProblem(stoppedWords(stoppedOf(failed), t, locale))
  }
  return (
    <WindowShell
      open
      onClose={() => (busy ? undefined : onClose())}
      icon={Ban}
      title={t('again.title', { count: open.length })}
      subtitle={numbers(open)}
      act={{ words: t('again.act'), onAct: () => void go(), busy, held: whyHeld(word) ? t('again.wordFirst') : null, icon: <Send size={14} aria-hidden /> }}
    >
      <div className="fw-leaving">
        {open.map((row) => (
          <Banner key={row.id} tone="warning" title={row.customer ? `${row.number} · ${row.customer}` : row.number}>
            {inOwn(row.no, locale)}
          </Banner>
        ))}
        <Field label={t('again.word')} hint={t('again.wordHint')}>
          <Textarea rows={2} maxLength={WHY.max} value={word} onChange={(event) => setWord(event.target.value)} />
        </Field>
        {problem ? <Banner tone="danger" title={problem} /> : null}
      </div>
    </WindowShell>
  )
}
