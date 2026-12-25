'use client'

import { useRef, useState, type ReactElement } from 'react'
import { RotateCcw } from 'lucide-react'
import { Banner, Field, useToast } from '@nexus/ui/components'
import { FilterChip } from '@nexus/ui/primitives'
import { plateOf } from '@nexus/factory-domain/shipping/collection/rules'
import { newIdempotencyKey } from '../../../lib/api/client'
import { Textarea } from '../../../lib/i18n/ds-parts'
import { formatDate } from '../../../lib/i18n/format'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { useMailNow } from '../../../lib/mail-now/context'
import { useUndo } from '../../../lib/undo/use-undo'
import { WindowShell } from '../../../lib/window-shell/view/WindowShell'
import { readUndo, shipShipment, undoDelivered, undoFetched, undoShipped, type UndoRead } from '../shipments/api'
import { openPdfWhenMade } from '../box-labels/open-pdf'
import { finishPack, papersOf, readPack } from '../pack-window/api'
import { printsItself } from '../pack-window/model'
import { OldNoteWindow } from './view/OldNoteWindow'
import { recordCollection } from '../shipments/collection/api'
import { nextDraft, passedOf, takerOf, WHO_TOOK, type DoorDraft, type DoorItem, type Passed } from './door'
import { DoorWindow } from './DoorWindow'
import { useAskAgain } from './ask-again'
import { useNoteLate } from './use-note-late'
import { lastLabelCame, lastNoteCame, newLabelsCame, noteCame } from './labels-came'
import { versionNow } from './version-now'
import '../pack-window/pack-window.css'
import { BACK_STOPS, backLines, doorItems, LEAVING_NS, numbers, oldNotes, stoppedOf, stoppedWords, undoArrivalWith, undoFetchedWith, undoWith, WHY, whyHeld, type LeavingRow, type Stopped, type Waiting } from './model'

/**
 * "It left": one press for one shipment or for all that wait for the driver. It is written at once; the customer hears it after the Undo time.
 * The message carries Undo (who may take it back); later the same way stands in the row's menu, "Take back…", with a word why.
 *
 *   one whose note says another day than today asks first: a new note, and it left (the first choice), or the old one goes with it
 *   what the door asks is asked once for all of the press, in one window, after those that may go have gone (./door.ts): the papers of the
 *   law, labels, who fetched them, a payment, a price. One that waits for a paper of the law stays, the others go · the message names both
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
  const locale = useLocale()
  const { doneWithUndo } = useUndo()
  const mail = useMailNow()
  return (gone) => {
    if (gone.length === 0) return
    // Never "they hear it" where no mail can go: then only the portal tells them.
    const words = t(mail && !mail.ready ? 'done.leftNoMail' : 'done.left', { count: gone.length, numbers: numbers(gone) })
    // What travels with its own invoice stays gone: no Undo is offered that the server would refuse.
    const back = gone.filter((row) => !row.noWayBack)
    if (!session.permissions.includes('shipping.ship.undo') || back.length === 0) return void toast(words, 'success')
    doneWithUndo({
      message: words,
      undo: async (key) => {
        for (const [index, row] of back.entries()) await undoShipped(api, row.id, null, undoWith(t('undo.reason')), back.length > 1 ? `${key}.${index}` : key)
      },
      undone: t('done.undone', { count: back.length, numbers: numbers(back) }),
      refusal: (error) => stoppedWords(stoppedOf(error), t, locale),
      onAnswer: onDone,
    })
  }
}

/** One of a press, with what the person passed for it. */
interface Going {
  readonly row: LeavingRow
  readonly passed: Passed
}
const going = (row: LeavingRow): Going => ({ row, passed: {} })
/** What became of the press so far: gone, stays with why, still waits for an answer. */
interface Before {
  readonly gone: readonly LeavingRow[]
  readonly stays: readonly { readonly row: LeavingRow; readonly stopped: Stopped }[]
  readonly waiting: readonly Waiting[]
}
const codesOf = (items: readonly Waiting[]): string => items.map(({ row, stops }) => `${row.id}:${stops.map((stop) => stop.code).join()}`).join()
const NOTHING_YET: Before = { gone: [], stays: [], waiting: [] }

/** Every new note went to a printer, or none was made: there is nothing to open. */
class NoPaper extends Error {}

export function useLeaving({ onDone }: { readonly onDone: () => void }): Leaving {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT(LEAVING_NS)
  const locale = useLocale()
  const { toast } = useToast()
  const said = useLeftNotice(onDone)
  const noteLate = useNoteLate()
  const askAgain = useAskAgain()
  const mayTakeBack = session.permissions.includes('shipping.ship.undo')
  const mayTakeBackArrival = session.permissions.includes('shipping.delivery.undo')
  const [busy, setBusy] = useState(false)
  /** What the door asks now, and what became of the others of the same press. */
  const [ask, setAsk] = useState<{ readonly turn: number; readonly start?: DoorDraft; readonly fresh: boolean; readonly before: Omit<Before, 'waiting'>; readonly items: readonly Waiting[] } | null>(null)
  /** What was typed in the question before. */
  const typed = useRef<DoorDraft | null>(null)
  const [old, setOld] = useState<{ readonly rows: readonly LeavingRow[]; readonly prints: boolean } | null>(null)
  const [back, setBack] = useState<{ readonly row: LeavingRow; readonly read: UndoRead | null; readonly failed: boolean } | null>(null)
  const [why, setWhy] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const sentence = (stopped: Stopped): string => stoppedWords(stopped, t, locale)

  /** `fresh`: a note of another day is annulled and made again with the press. The answer: the shipments whose new note must still open as a PDF. */
  const run = async (rows: readonly Going[], before: Before, fresh: boolean): Promise<{ readonly ids: string[]; readonly labels: boolean | readonly string[] }> => {
    setBusy(true)
    const gone = [...before.gone]
    const stays = [...before.stays]
    const waiting = [...before.waiting]
    const open: string[] = []
    /** The boxes whose label did not go to a printer: it opens with the note. One that did is not printed a second time. `all`: an older server names none. */
    const boxes: string[] = []
    let all = false
    const late = (row: LeavingRow) => (word: 'CAME' | 'LATE' | 'UNKNOWN') => (word === 'LATE' ? toast(t('door.box.notOut', { number: row.number }), 'danger', { duration: 15_000 }) : undefined)
    const lateNote = (row: LeavingRow) => (word: 'CAME' | 'LATE' | 'UNKNOWN') => (word === 'LATE' ? noteLate(row) : undefined)
    try {
      for (const { row, passed } of rows) {
        try {
          if (fresh && row.noteDay) {
            const made = await finishPack(api, row.id, row.version, { leaves: true, newNote: true, ...passed }, newIdempotencyKey())
            // The note or a box label did not come out of a printer: both open as one PDF.
            if (made.left && ((made.note.id !== null && !made.note.printed) || (made.labels.due && !made.labels.printed))) open.push(row.id)
            if (made.left && made.labels.toPaper) boxes.push(...made.labels.toPaper)
            else if (made.left && made.labels.due && !made.labels.printed) all = true
            if (made.left) void newLabelsCame(api, row.id, [...(made.labels.boxIds ?? []), ...(made.labels.coming ?? [])]).then(late(row))
            if (made.left && made.note.printed) void noteCame(api, row.id).then(lateNote(row))
            if (made.left) gone.push(row)
            else stays.push({ row, stopped: made.waits?.no ? { kind: 'no', no: made.waits.no } : { kind: 'said', key: made.waits?.asked ? 'problem.creditAsked' : 'problem.credit', words: null } })
          } else {
            await shipShipment(api, row.id, row.version, passed)
            gone.push(row)
            void lastLabelCame(api, row.id, passed.override?.codes ?? []).then(late(row))
            void lastNoteCame(api, row.id).then(lateNote(row))
          }
        } catch (error) {
          const seen = stoppedOf(error)
          // The old note may be annulled already, and the driver still holds it: the paper is printed again.
          const stopped: Stopped = fresh && row.noteDay && seen.kind === 'said' && seen.key === 'problem.lost' ? { ...seen, key: 'problem.lostNote' } : seen
          if (stopped.kind === 'ask') waiting.push({ row, stops: stopped.stops, passed })
          else stays.push({ row, stopped })
        }
      }
    } finally {
      setBusy(false)
      onDone()
    }
    // Asked once for all that wait; the message comes after the answer.
    if (waiting.length > 0) setAsk((now) => ({ turn: (now?.turn ?? 0) + 1, ...(now && typed.current ? { start: nextDraft(typed.current, codesOf(now.items) === codesOf(waiting)) } : {}), items: waiting, fresh, before: { gone, stays } }))
    else end({ gone, stays })
    return { ids: open, labels: all || boxes }
  }
  /** What left says so, with Undo; what stays says why. Goods somebody said no to: who and why in a window, where they are asked again. */
  const end = ({ gone, stays }: Pick<Before, 'gone' | 'stays'>) => {
    setAsk(null)
    said(gone)
    for (const { row, stopped } of stays) if (stopped.kind !== 'no') toast(t('stays', { number: row.number, why: sentence(stopped) }), 'danger')
    askAgain.ask(stays.flatMap(({ row, stopped }) => (stopped.kind === 'no' ? [{ id: row.id, number: row.number, customer: row.customer, no: stopped.no }] : [])))
  }
  /** One press, and the new notes after it: on the site's printer, else as one PDF (its tab opens on the press itself). */
  const press = (rows: readonly Going[], before: Before, fresh: boolean) => {
    if (!fresh || old?.prints) return void run(rows, before, fresh).then(({ ids }) => (ids.length > 0 ? toast(t('note.notPrinted'), 'danger') : undefined))
    openPdfWhenMade(async () => {
      const { ids, labels } = await run(rows, before, fresh)
      if (ids.length === 0) throw new NoPaper()
      return papersOf(api, ids, { labels })
    }, 'delivery-notes.pdf').catch((error: unknown) => (error instanceof NoPaper ? undefined : toast(t('note.notOpened'), 'danger')))
  }
  /**
   * The answer to the door's question: those that may go leave with it; one that waits for a paper of the law stays and is named. Who took the
   * goods is kept on each of them first; the note they signed is still to come, and the history says so.
   */
  const answered = async (draft: DoorDraft, going: readonly DoorItem[]) => {
    if (!ask) return
    typed.current = draft
    setBusy(true)
    const items: Going[] = []
    const stays = [...ask.before.stays]
    for (const { row, stops, passed } of ask.items) {
      const item = going.find((one) => one.id === row.id)
      if (!item) {
        stays.push({ row, stopped: { kind: 'ask', stops } })
        continue
      }
      try {
        // A label that was printed moved the shipment on: the press names the version it has now.
        let version = await versionNow(api, draft, row.id, row.version)
        let whoReason: string | null = null
        if (stops.some((stop) => stop.code === WHO_TOOK)) {
          const taker = takerOf(draft, item)
          const plate = plateOf(taker.plate)
          const kept = await recordCollection(api, row.id, { version, collectedByName: taker.name.trim(), vehiclePlate: plate || null }, newIdempotencyKey())
          version = kept.shipment.version
          if (kept.missing.length > 0) whoReason = t('took.reason')
        }
        items.push({ row: { ...row, version }, passed: passedOf(item, draft, passed, whoReason) })
      } catch (error) {
        stays.push({ row, stopped: stoppedOf(error) })
      }
    }
    press(items, { ...ask.before, stays, waiting: [] }, ask.fresh)
  }
  /** What went is gone and says so; what was asked about stays. */
  const notNow = () => (busy || !ask ? undefined : end(ask.before))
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
    left: (rows) => (rows.length === 0 || busy ? undefined : oldNotes(rows).length > 0 ? askOldNotes(rows) : void run(rows.map(going), NOTHING_YET, false)),
    takeBack: openBack,
    busy,
    mayTakeBack,
    mayTakeBackArrival,
    windows: (
      <>
        {ask ? (
          // Every question is a new window: no line of the one before stays green in it.
          <DoorWindow key={ask.turn} start={ask.start} items={doorItems(ask.items)} busy={busy} onClose={notNow} onGo={(draft, going) => void answered(draft, going)} />
        ) : null}
        {askAgain.window}
        {old && ask === null ? (
          <OldNoteWindow
            rows={oldNotes(old.rows)}
            mayAnnul={['shipping.ddt.cancel', 'shipping.ddt.issue', 'shipping.pack'].every((right) => session.permissions.includes(right))}
            busy={busy}
            onClose={() => setOld(null)}
            onGo={(fresh) => {
              press(old.rows.map(going), NOTHING_YET, fresh)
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
                  <span className="fw-leaving-chips">
                    {([fetched ? 'customer' : 'driver', 'wrong', 'more'] as const).map((key) => (
                      <FilterChip key={key} pressed={why === t(`back.ready.${key}`)} onClick={() => setWhy(t(`back.ready.${key}`))}>
                        {t(`back.ready.${key}`)}
                      </FilterChip>
                    ))}
                  </span>
                  <Field label={t('back.why')} hint={t('back.whyHint')}>
                    <Textarea rows={2} maxLength={WHY.max} value={why} onChange={(event) => setWhy(event.target.value)} />
                  </Field>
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
