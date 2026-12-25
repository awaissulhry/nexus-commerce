'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { Banner, Field, useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { useOfficeApi } from '../../../../lib/session/context'
import { undoRefusalSaid } from '../../../../lib/undo/model'
import { useUndoWords } from '../../../../lib/undo/words'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { useFlowWords } from '../record/flow-words'
import { refusalText } from '../record/take-back/model'
import { endMessage } from '../record/take-back/standing'
import { readRefusalBack, takeRefusalBack, type RefusalBack } from './look-api'

const REASON_MIN = 3

/**
 * The page of an order we said no to: when, who, the words the customer read, and "Take the no back". One press while nobody was told; once the
 * customer read it, a small window asks why, and they are told that we look at the order again.
 */
export function RefusedBack({ requestId, version, number, reason, onDone }: { readonly requestId: string; readonly version: number; readonly number: string; readonly reason: string | null; readonly onDone: () => void }) {
  const api = useOfficeApi()
  const f = useFlowWords()
  const u = useUndoWords()
  const locale = useLocale()
  const { toast } = useToast()
  const [read, setRead] = useState<RefusalBack['refused']>(null)
  const [asking, setAsking] = useState(false)
  const [words, setWords] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const key = useRef<{ readonly body: string; readonly key: string } | null>(null)
  const load = useCallback((signal?: AbortSignal) => readRefusalBack(api, requestId, signal).then((answer) => setRead(answer.refused), () => undefined), [api, requestId])
  useEffect(() => {
    const abort = new AbortController()
    void load(abort.signal)
    return () => abort.abort()
  }, [load, version])
  if (!read) return null
  const back = async () => {
    const body = words.trim() ? { reason: words.trim() } : {}
    const text = JSON.stringify(body)
    if (key.current?.body !== text) key.current = { body: text, key: newIdempotencyKey() }
    setBusy(true)
    setProblem(null)
    try {
      await takeRefusalBack(api, requestId, body, key.current.key)
      endMessage('REFUSE', requestId)
      setAsking(false)
      onDone()
      toast(f('tb.done.REFUSE', { number }), 'success')
    } catch (error) {
      setProblem(refusalText(undoRefusalSaid(error, locale, u, isApiError(error) && error.kind === 'invalid' ? f('tb.reasonFirst') : null)))
      void load()
    } finally {
      setBusy(false)
    }
  }
  const day = formatDate(read.at, { locale })
  const held = busy ? f('tb.busy') : !read.door.offered ? f('tb.noRight') : read.door.held ? read.door.held[locale] : null
  return (
    <>
      <Banner
        tone="danger"
        title={read.by ? f('tb.refused.titleBy', { day, by: read.by }) : f('tb.refused.title', { day })}
        action={
          <Button size="sm" variant="secondary" heldReason={held} onClick={() => (read.door.asksReason ? setAsking(true) : void back())}>
            <RotateCcw size={14} aria-hidden /> {f('tb.refused.press')}
          </Button>
        }
      >
        {reason ? f(read.told ? 'tb.refused.words' : 'tb.refused.willRead', { reason }) : read.told ? null : f('tb.refused.quiet')}
        {problem && !asking ? <p role="alert">{problem}</p> : null}
      </Banner>
      {asking ? (
        <WindowShell open size="md" icon={RotateCcw} tone="blue" onClose={() => (setAsking(false), setProblem(null))} title={f('tb.refused.window')} subtitle={number} act={{ words: f('tb.press'), icon: <RotateCcw aria-hidden />, held: busy ? f('tb.busy') : words.trim().length < REASON_MIN ? f('tb.reasonFirst') : null, onAct: () => void back() }}>
          {problem ? <Banner tone="danger" title={problem} /> : null}
          <Banner tone="info" title={f('tb.refused.told')} />
          <Field label={f('tb.why')} hint={f('tb.whyHint')}>
            <Textarea rows={2} maxLength={500} value={words} autoFocus onChange={(event) => setWords(event.target.value)} />
          </Field>
        </WindowShell>
      ) : null}
    </>
  )
}
