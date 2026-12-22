'use client'

import { useState, type ReactElement } from 'react'
import { RotateCcw } from 'lucide-react'
import { Banner, Field, useToast } from '@nexus/ui/components'
import { FilterChip } from '@nexus/ui/primitives'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey } from '../../../lib/api/client'
import { Textarea } from '../../../lib/i18n/ds-parts'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useUndo } from '../../../lib/undo/use-undo'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { WindowShell } from '../../../lib/window-shell/view/WindowShell'
import { readUndo, shipShipment, undoShipped, type UndoRead } from '../shipments/api'
import '../pack-window/pack-window.css'
import { backLines, LEAVING_NS, numbers, passedWith, stoppedOf, undoWith, WHY, whyHeld, type LeavingRow, type Passed, type Stopped } from './model'

/**
 * "It left": one press for one shipment or for all that wait for the driver. It is written at once; the customer hears it after the Undo time.
 * The message carries Undo (who may take it back); later the same way stands in the row's menu, "Take back…", with a word why.
 *
 *   one that a warning stops asks it, each stop with its own yes · one that a law paper stops says which, with the way to it · of several, those
 *   that go are gone and the message names those that stay
 */
export interface Leaving {
  readonly left: (rows: readonly LeavingRow[]) => void
  readonly takeBack: (row: LeavingRow) => void
  readonly busy: boolean
  readonly mayTakeBack: boolean
  /** The windows of the two acts: put them once on the page (inside the catalogue `leaving`). */
  readonly windows: ReactElement
}

/** What is said once goods left, with Undo for who may take them back; any window that lets goods leave says it this way. */
export function useLeftNotice(onDone: () => void): (gone: readonly LeavingRow[]) => void {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(LEAVING_NS)
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  return (gone) => {
    if (gone.length === 0) return
    const words = t('done.left', { count: gone.length, numbers: numbers(gone) })
    if (!session.permissions.includes('shipping.ship.undo')) return void toast(words, 'success')
    doneWithUndo({
      message: words,
      undo: async (key) => {
        for (const [index, row] of gone.entries()) await undoShipped(api, row.id, null, undoWith(t('undo.reason')), gone.length > 1 ? `${key}.${index}` : key)
      },
      undone: t('done.undone', { count: gone.length, numbers: numbers(gone) }),
      refusal: (error) => sentenceOf(stoppedOf(error), t),
      onAnswer: onDone,
    })
  }
}

const sentenceOf = (stopped: Stopped, t: (key: string) => string): string => (stopped.kind === 'papers' ? stopped.words : stopped.kind === 'said' ? (stopped.words ?? t(stopped.key)) : stopped.warnings.map((warning) => warning.words).join(' '))

export function useLeaving({ onDone, onPapers }: { readonly onDone: () => void; readonly onPapers?: (row: LeavingRow) => void }): Leaving {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(LEAVING_NS)
  const locale = useLocale()
  const { toast } = useToast()
  const said = useLeftNotice(onDone)
  const mayTakeBack = session.permissions.includes('shipping.ship.undo')
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<{ readonly row: LeavingRow; readonly stopped: Extract<Stopped, { kind: 'ask' }>; readonly passed: Passed; readonly gone: readonly LeavingRow[]; readonly rest: readonly LeavingRow[] } | null>(null)
  const [back, setBack] = useState<{ readonly row: LeavingRow; readonly read: UndoRead | null; readonly failed: boolean } | null>(null)
  const [why, setWhy] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const sentence = (stopped: Stopped): string => sentenceOf(stopped, t)

  const run = async (rows: readonly LeavingRow[], first: Passed = {}, before: readonly LeavingRow[] = []) => {
    setBusy(true)
    const gone = [...before]
    const stays: { readonly row: LeavingRow; readonly stopped: Stopped }[] = []
    try {
      for (const [index, row] of rows.entries()) {
        try {
          await shipShipment(api, row.id, row.version, index === 0 ? first : {})
          gone.push(row)
        } catch (error) {
          const stopped = stoppedOf(error)
          // Asked at once; the ones after it go on after the answer.
          if (stopped.kind === 'ask') return setAsk({ row, stopped, passed: index === 0 ? first : {}, gone, rest: rows.slice(index + 1) })
          stays.push({ row, stopped })
        }
      }
    } finally {
      setBusy(false)
      onDone()
    }
    setAsk(null)
    said(gone)
    for (const { row, stopped } of stays) {
      if (stopped.kind === 'papers' && onPapers) onPapers(row)
      toast(t('stays', { number: row.number, why: sentence(stopped) }), 'danger')
    }
  }

  const openBack = (row: LeavingRow) => {
    setWhy('')
    setProblem(null)
    setBack({ row, read: null, failed: false })
    readUndo(api, row.id).then((read) => setBack({ row, read, failed: false }), () => setBack({ row, read: null, failed: true }))
  }
  const goBack = async () => {
    if (!back) return
    setBusy(true)
    setProblem(null)
    try {
      await undoShipped(api, back.row.id, null, undoWith(why), newIdempotencyKey())
      setBack(null)
      toast(t('done.undone', { count: 1, numbers: back.row.number }), 'success')
    } catch (error) {
      setProblem(sentence(stoppedOf(error)))
    } finally {
      setBusy(false)
      onDone()
    }
  }
  const [first, then] = back?.read ? backLines(back.read.shipped) : []
  const stop = back?.read ? (back.read.shipped.offered ? back.read.shipped.held : t('back.notOffered')) : null

  return {
    left: (rows) => (rows.length > 0 && !busy ? void run(rows) : undefined),
    takeBack: openBack,
    busy,
    mayTakeBack,
    windows: (
      <>
        <DoItAnywayWindow
          open={ask !== null}
          onClose={() => {
            // What went is gone and says so; the one that was asked stays, and those after it too.
            if (ask) said(ask.gone)
            setAsk(null)
          }}
          warnings={ask?.stopped.warnings ?? []}
          act={{ words: t('act.left'), busy, run: (override: OverrideInput) => (ask ? void run([ask.row, ...ask.rest], passedWith(ask.stopped, override, ask.passed), ask.gone) : undefined) }}
        />
        {back ? (
          <WindowShell
            open
            onClose={() => setBack(null)}
            icon={RotateCcw}
            title={t('back.title', { number: back.row.number })}
            subtitle={t('back.sub')}
            act={{ words: t('act.back'), onAct: () => void goBack(), busy, held: back.failed ? t('back.unread') : !back.read ? t('back.reading') : (stop ?? (whyHeld(why) ? t('back.whyFirst') : null)), icon: <RotateCcw size={14} aria-hidden /> }}
          >
            <div className="fw-leaving">
              <Banner tone={stop ? 'warning' : 'info'} title={stop ?? (first ? t(first.key, first.day ? { day: formatDate(`${first.day}T12:00:00Z`, { locale }) } : {}) : t('back.reading'))}>
                {stop || !then ? null : t(then.key)}
              </Banner>
              {stop ? null : (
                <>
                  <Field label={t('back.why')} hint={t('back.whyHint')}>
                    <Textarea rows={2} maxLength={WHY.max} value={why} onChange={(event) => setWhy(event.target.value)} />
                  </Field>
                  <span className="fw-leaving-chips">
                    {(['driver', 'wrong', 'more'] as const).map((key) => (
                      <FilterChip key={key} pressed={why === t(`back.ready.${key}`)} onClick={() => setWhy(t(`back.ready.${key}`))}>
                        {t(`back.ready.${key}`)}
                      </FilterChip>
                    ))}
                  </span>
                </>
              )}
              {problem ? <Banner tone="danger" title={problem} /> : null}
            </div>
          </WindowShell>
        ) : null}
      </>
    ),
  }
}
