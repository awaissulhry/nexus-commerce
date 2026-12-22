'use client'

import { useState, type ReactElement } from 'react'
import { FileWarning, RotateCcw } from 'lucide-react'
import { Banner, Field, useToast } from '@nexus/ui/components'
import { FilterChip } from '@nexus/ui/primitives'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { newIdempotencyKey } from '../../../lib/api/client'
import { companyPrefix } from '../../../lib/session/session'
import { Textarea } from '../../../lib/i18n/ds-parts'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useUndo } from '../../../lib/undo/use-undo'
import { DoItAnywayWindow } from '../../../lib/window-shell/view/DoItAnywayWindow'
import { WindowShell } from '../../../lib/window-shell/view/WindowShell'
import { readUndo, shipShipment, undoDelivered, undoFetched, undoShipped, type UndoRead } from '../shipments/api'
import { openPdfWhenMade } from '../box-labels/open-pdf'
import { finishPack, papersOf, readPack } from '../pack-window/api'
import { BorderPapers } from '../papers-needed/BorderPapers'
import { printsItself } from '../pack-window/model'
import { OldNoteWindow } from './view/OldNoteWindow'
import '../pack-window/pack-window.css'
import { BACK_STOPS, backLines, LEAVING_NS, numbers, oldNotes, passedWith, stoppedOf, undoArrivalWith, undoFetchedWith, undoWith, WHY, whyHeld, type LeavingRow, type Passed, type Stopped } from './model'

/**
 * "It left": one press for one shipment or for all that wait for the driver. It is written at once; the customer hears it after the Undo time.
 * The message carries Undo (who may take it back); later the same way stands in the row's menu, "Take back…", with a word why.
 *
 *   one whose note says another day than today asks first: a new note, and it left (the first choice), or the old one goes with it
 *   one that a warning stops asks it, each stop with its own yes · one that a law paper stops says which, with the way to it · of several, those
 *   that go are gone and the message names those that stay
 */
export interface Leaving {
  readonly left: (rows: readonly LeavingRow[]) => void
  readonly takeBack: (row: LeavingRow) => void
  readonly busy: boolean
  readonly mayTakeBack: boolean
  /** An arrival may be taken back (shipping.delivery.undo). */
  readonly mayTakeBackArrival: boolean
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
    // What travels with its own invoice stays gone: no Undo is offered that the server would refuse.
    const back = gone.filter((row) => !row.noWayBack)
    if (!session.permissions.includes('shipping.ship.undo') || back.length === 0) return void toast(words, 'success')
    doneWithUndo({
      message: words,
      undo: async (key) => {
        for (const [index, row] of back.entries()) await undoShipped(api, row.id, null, undoWith(t('undo.reason')), back.length > 1 ? `${key}.${index}` : key)
      },
      undone: t('done.undone', { count: back.length, numbers: numbers(back) }),
      refusal: (error) => sentenceOf(stoppedOf(error), t),
      onAnswer: onDone,
    })
  }
}

/** Every new note went to a printer, or none was made: there is nothing to open. */
class NoPaper extends Error {}

const sentenceOf = (stopped: Stopped, t: (key: string) => string): string => (stopped.kind === 'papers' ? t('papers.text') : stopped.kind === 'said' ? (stopped.words ?? t(stopped.key)) : stopped.warnings.map((warning) => warning.words).join(' '))

export function useLeaving({ onDone }: { readonly onDone: () => void }): Leaving {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(LEAVING_NS)
  const locale = useLocale()
  const { toast } = useToast()
  const said = useLeftNotice(onDone)
  const mayTakeBack = session.permissions.includes('shipping.ship.undo')
  const mayTakeBackArrival = session.permissions.includes('shipping.delivery.undo')
  const [busy, setBusy] = useState(false)
  const [ask, setAsk] = useState<{ readonly row: LeavingRow; readonly stopped: Extract<Stopped, { kind: 'ask' }>; readonly passed: Passed; readonly gone: readonly LeavingRow[]; readonly rest: readonly LeavingRow[]; readonly fresh: boolean } | null>(null)
  const [old, setOld] = useState<{ readonly rows: readonly LeavingRow[]; readonly prints: boolean } | null>(null)
  const [back, setBack] = useState<{ readonly row: LeavingRow; readonly read: UndoRead | null; readonly failed: boolean } | null>(null)
  const [why, setWhy] = useState('')
  /** Goods that stay for a paper of the law: it is named, with who makes it. */
  const [papersOfRow, setPapersOfRow] = useState<LeavingRow | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  const sentence = (stopped: Stopped): string => sentenceOf(stopped, t)

  /** `fresh`: a note of another day is annulled and made again with the press. The answer: the shipments whose new note must still open as a PDF. */
  const run = async (rows: readonly LeavingRow[], first: Passed = {}, before: readonly LeavingRow[] = [], fresh = false): Promise<string[]> => {
    setBusy(true)
    const gone = [...before]
    const open: string[] = []
    const stays: { readonly row: LeavingRow; readonly stopped: Stopped }[] = []
    try {
      for (const [index, row] of rows.entries()) {
        try {
          const passed = index === 0 ? first : {}
          if (fresh && row.noteDay) {
            const made = await finishPack(api, row.id, row.version, { leaves: true, newNote: true, ...passed }, newIdempotencyKey())
            if (made.left && made.note.id !== null && !made.note.printed) open.push(row.id)
            if (made.left) gone.push(row)
            else stays.push({ row, stopped: { kind: 'said', key: made.waits?.asked ? 'problem.creditAsked' : 'problem.credit', words: null } })
          } else {
            await shipShipment(api, row.id, row.version, passed)
            gone.push(row)
          }
        } catch (error) {
          const stopped = stoppedOf(error)
          // Asked at once; the ones after it go on after the answer.
          if (stopped.kind === 'ask') {
            setAsk({ row, stopped, passed: index === 0 ? first : {}, gone, rest: rows.slice(index + 1), fresh })
            return open
          }
          stays.push({ row, stopped })
        }
      }
    } finally {
      setBusy(false)
      onDone()
    }
    setAsk(null)
    said(gone)
    // The first one that waits for a paper of the law opens it, with who makes it; the others are named.
    const paper = stays.find(({ stopped }) => stopped.kind === 'papers')?.row ?? null
    setPapersOfRow(paper)
    for (const { row, stopped } of stays) {
      if (row === paper) continue
      toast(t('stays', { number: row.number, why: sentence(stopped) }), 'danger')
    }
    return open
  }
  /** One press, and the new notes after it: on the site's printer, else as one PDF (its tab opens on the press itself). */
  const press = (rows: readonly LeavingRow[], first: Passed, before: readonly LeavingRow[], fresh: boolean) => {
    if (!fresh || old?.prints) return void run(rows, first, before, fresh)
    openPdfWhenMade(async () => {
      const ids = await run(rows, first, before, fresh)
      if (ids.length === 0) throw new NoPaper()
      return papersOf(api, ids)
    }, 'delivery-notes.pdf').catch((error: unknown) => (error instanceof NoPaper ? undefined : toast(t('note.notOpened'), 'danger')))
  }
  const askOldNotes = (rows: readonly LeavingRow[]) => {
    setOld({ rows, prints: false })
    readPack(api, oldNotes(rows)[0]!.id).then((facts) => setOld((now) => (now?.rows === rows ? { rows, prints: printsItself(facts) } : now)), () => undefined)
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
      // Goods the customer fetched left and arrived with one press: the way back is one press too.
      const here = back.row.arrived !== true || (back.row.fetched === true && Boolean(back.read?.delivered.here))
      if (back.row.arrived && here) await undoFetched(api, back.row.id, undoFetchedWith(why))
      else if (back.row.arrived) await undoDelivered(api, back.row.id, null, undoArrivalWith(why), newIdempotencyKey())
      else await undoShipped(api, back.row.id, null, undoWith(why), newIdempotencyKey())
      setBack(null)
      toast(!here ? t('done.onTheWay', { number: back.row.number }) : t('done.undone', { count: 1, numbers: back.row.number }), 'success')
    } catch (error) {
      setProblem(sentence(stoppedOf(error)))
    } finally {
      setBusy(false)
      onDone()
    }
  }
  const arrived = back?.row.arrived === true
  // Goods the customer fetched are here again with one press (the server says so); any other arrival is on its way again.
  const fetched = arrived && back?.row.fetched === true && Boolean(back.read?.delivered.here)
  const [first, then] = back?.read ? (arrived ? [{ key: fetched ? 'back.whatFetched' : 'back.whatArrived', day: null as string | null }] : backLines(back.read.shipped)) : []
  const door = back?.read ? (arrived ? back.read.delivered : back.read.shipped) : null
  const code = back?.read ? ((arrived ? (fetched ? back.read.delivered.here?.stop : null) : back.read.shipped.stop) ?? null) : null
  const stop = door ? (!door.offered ? t('back.notOffered') : code && (BACK_STOPS as readonly string[]).includes(code) ? t(`back.stop.${code}`) : door.held) : null

  return {
    left: (rows) => (rows.length === 0 || busy ? undefined : oldNotes(rows).length > 0 ? askOldNotes(rows) : void run(rows)),
    takeBack: openBack,
    busy,
    mayTakeBack,
    mayTakeBackArrival,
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
          act={{ words: t('act.left'), busy, run: (override: OverrideInput) => (ask ? press([ask.row, ...ask.rest], passedWith(ask.stopped, override, ask.passed), ask.gone, ask.fresh) : undefined) }}
        />
        {papersOfRow && ask === null && old === null ? (
          <WindowShell open onClose={() => setPapersOfRow(null)} icon={FileWarning} tone="yellow" title={t('papers.title', { number: papersOfRow.number })} subtitle={t('papers.text')}>
            <BorderPapers shipmentId={papersOfRow.id} prefix={session.company ? companyPrefix(session.company.code) : ''} law />
          </WindowShell>
        ) : null}
        {old && ask === null ? (
          <OldNoteWindow
            rows={oldNotes(old.rows)}
            mayAnnul={['shipping.ddt.cancel', 'shipping.ddt.issue', 'shipping.pack'].every((right) => session.permissions.includes(right))}
            busy={busy}
            onClose={() => setOld(null)}
            onGo={(fresh) => {
              press(old.rows, {}, [], fresh)
              setOld(null)
            }}
          />
        ) : null}
        {back ? (
          <WindowShell
            open
            onClose={() => setBack(null)}
            icon={RotateCcw}
            title={t(arrived && !fetched ? 'back.titleArrived' : 'back.title', { number: back.row.number })}
            subtitle={t(arrived ? 'back.subArrived' : 'back.sub')}
            act={{ words: t('act.back'), onAct: () => void goBack(), busy, held: back.failed ? t('back.unread') : !back.read ? t('back.reading') : (stop ?? (whyHeld(why) ? t('back.whyFirst') : null)), icon: <RotateCcw size={14} aria-hidden /> }}
          >
            <div className="fw-leaving">
              <Banner tone={stop ? 'warning' : 'info'} title={stop ?? (first ? t(first.key, first.day ? { day: formatDate(`${first.day}T12:00:00Z`, { locale }) } : {}) : t('back.reading'))}>
                {stop || !then ? null : t(then.key)}
              </Banner>
              {!stop && !arrived && back.read?.shipped.filed ? (
                <Banner tone="warning" title={t('back.filed', { number: back.read.shipped.filed })}>
                  {t('back.filedText')}
                </Banner>
              ) : null}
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
