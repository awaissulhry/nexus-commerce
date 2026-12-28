'use client'

/**
 * What the ticked orders can do, for Needs you, All orders and the trash. What can be taken back is done at once with Undo; what
 * cannot (a paid label, an invoice number, "shipped", delete for good) asks once and says how many. An order that waits for a person is
 * named first, with the server's reason: "Release" and "Mark shipped" never take it along without a word.
 */
import { useState, type ReactNode } from 'react'
import { Download, FileText, PauseCircle, PlayCircle, Printer, Star, Tag as TagIcon, Trash2, Truck, Undo2 } from 'lucide-react'
import type { OrderRow } from '@nexus/shared/orders'
import { ConfirmPhraseField, Modal } from '@/design-system/components'
import { SelectionLabel } from '@/design-system/grid'
import { Button } from '@/design-system/primitives'
import { keptWords, mustShip, plural, reviewWords } from '../_lib/words'
import { SteadyWords } from '../../_shared/steady-words/SteadyWords'
import * as act from '../_window/acts'
import { Foot } from '../_window/Foot'
import { lateAtAmazon } from '../_window/holdModel'
import { HoldWindow } from '../_window/HoldWindow'
import { LabelsWindow, type LabelOrder } from '../_window/LabelsWindow'
import { ShippedWindow } from '../_window/ShippedWindow'
import { TagWindow } from '../_window/TagWindow'
import { changedOrder } from '../_window/useOrder'
import { useOrders } from '../_shell/OrdersShell'
import { PURGE_HELD, PURGE_PERMISSION } from '../../fulfillment/_lib/heldWords'
import { releaseQuestion } from './waits'
import { WaitWindow } from './WaitWindow'
import { useTold } from './useTold'
import s from '../_window/windows.module.css'

type Asked = 'labels' | 'hold' | 'tag' | 'invoices' | 'trash' | 'delete' | null
export interface BulkInput {
  ids: readonly string[]
  /** The rows on the screen, for the names and the clocks. */
  rows: readonly OrderRow[]
  kind?: 'needs' | 'all' | 'trash'
  narrow: boolean
  clear: () => void
  onExport?: () => void
}
export const NO_RIGHT = 'You do not have the right for this. Ask the owner.'
const PHRASE = 'DELETE'

export function useBulk({ ids, rows, kind = 'needs', narrow, clear, onExport }: BulkInput): { buttons: ReactNode; windows: ReactNode } {
  const { done, fail } = useTold()
  const { has } = useOrders()
  const [asked, setAsked] = useState<{ what: Exclude<Asked, null>; ids: string[] } | null>(null)
  /** What waits for a person among the ticked orders, read before the window opens: so nothing in it moves. */
  const [waits, setWaits] = useState<{ what: act.AskAct; ids: string[]; rows: OrderRow[]; asks: act.AskAnswer } | null>(null)
  const [labels, setLabels] = useState<LabelOrder[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [phrase, setPhrase] = useState('')
  const n = asked?.ids.length ?? ids.length
  const working = busy ? 'One moment…' : null
  const chosen = rows.filter((row) => ids.includes(row.id))

  const [wrong, setWrong] = useState<string | null>(null)
  /** While the reasons are read the buttons are held, and a held button is another element: the focus goes back to the one that stands there now. */
  const pressed = (label: string) => () => document.querySelector<HTMLElement>(`[data-press="${label}"]`)
  const close = () => { setAsked(null); setWaits(null); setWrong(null) }
  /** `work` answers what stopped all of it: then the window stays with what was typed, and the orders stay ticked. */
  const run = async (work: () => Promise<string | null>) => {
    if (busy) return
    setBusy(true); setWrong(null)
    let stopped: string | null = null
    try { stopped = await work() } finally { setBusy(false); changedOrder(null) }
    if (!stopped) { close(); clear() } else if (asked || waits) setWrong(stopped)
    else fail(stopped)
  }
  /** "3 orders on hold. 2 not: the parcel has left." */
  const told = ({ done: count, not, error }: act.Many, words: string, all: number, undo?: () => Promise<string | null>): string | null => {
    if (error) return error
    if (count) done(`${plural(count, 'order')} ${words}.`, undo)
    if (count < all) fail(`${plural(all - count, 'order')} not: ${not.slice(0, 3).join(' ') || 'nothing had to change.'}`)
    return null
  }
  /** Undo only when every one of them can be held again as it was. */
  const release = (list: string[]) => run(async () => { const answer = await act.releaseMany(list); return told(answer, 'released', list.length, answer.undo.length === answer.done ? () => act.putHoldsBack(answer.undo) : undefined) })
  const look = async (what: act.AskAct) => {
    if (busy) return
    const list = [...ids]
    setBusy(true); setWrong(null)
    const answer = await act.askBefore(what, list)
    setBusy(false)
    if (answer.error !== null) fail(`Nothing was changed. ${answer.error}`)
    else if (what === 'release' && !answer.data.lines.length) void release(list)
    else setWaits({ what, ids: list, rows: chosen, asks: answer.data })
  }
  const trash = (list: string[]) => run(async () => { const answer = await act.toTrash(list); if (answer.error === null) done(`${plural(list.length, 'order')} in the trash.`, async () => (await act.fromTrash(list)).error); return answer.error })
  const back = () => run(async () => { const list = [...ids]; const answer = await act.fromTrash(list); if (answer.error === null) done(`${plural(list.length, 'order')} back in All orders.`, async () => (await act.toTrash(list)).error); return answer.error })
  const reviews = () => run(async () => { const answer = await act.askReviews(ids); if (answer.error !== null) return answer.error; const { good, bad } = reviewWords(answer.data); if (good) done(good); if (bad) fail(bad); return null })

  const button = (Icon: typeof TagIcon, label: string, press: () => void, options: { primary?: boolean; right?: string; danger?: boolean } = {}) => (
    <Button key={label} data-press={label} size={narrow ? 'md' : 'sm'} touch={narrow} variant={options.primary ? 'primary' : options.danger ? 'danger-outline' : 'secondary'} heldReason={options.right && !has(options.right) ? (options.right === PURGE_PERMISSION ? PURGE_HELD : NO_RIGHT) : working} onClick={press}><Icon size={13} aria-hidden /> <SelectionLabel>{label}</SelectionLabel></Button>
  )
  const ask = (what: Exclude<Asked, null>) => { setPhrase(''); setWrong(null); setAsked({ what, ids: [...ids] }) }
  const print = button(Printer, 'Print labels', () => setLabels(chosen.map((row) => ({ id: row.id, number: row.number, who: row.buyer }))), { primary: true, right: 'outbound.manage' })
  const hold = button(PauseCircle, 'Hold', () => ask('hold'), { right: 'outbound.manage' })
  const tag = button(TagIcon, 'Tag', () => ask('tag'), { right: 'orders.edit' })
  const buttons = kind === 'trash' ? <>{button(Undo2, 'Put back', () => void back(), { primary: true, right: 'orders.edit' })}{button(Trash2, 'Delete for good', () => ask('delete'), { danger: true, right: PURGE_PERMISSION })}</>
    : kind === 'needs' ? <>{print}{button(PlayCircle, 'Release', () => void look('release'), { right: 'outbound.manage' })}{hold}{tag}</>
      : (
        <>
          {print}{button(Truck, 'Mark shipped', () => void look('shipped'), { right: 'orders.edit' })}{hold}{tag}{button(FileText, 'Make invoices', () => ask('invoices'), { right: 'orders.edit' })}{button(Star, 'Ask for a review', () => void reviews(), has('reviews.manage') ? {} : { right: 'orders.edit' })}
          {onExport && button(Download, 'Export', onExport, { right: 'orders.export' })}{button(Trash2, 'Move to trash', () => { if (chosen.length < ids.length || chosen.some(mustShip)) ask('trash'); else void trash([...ids]) }, { right: 'orders.edit' })}
        </>
      )

  const once = (title: string, sub: string, yes: string, press: () => void, danger?: boolean, held?: string | null, children?: ReactNode) => (
    <Modal open onClose={() => { if (!busy) close() }} size="sm" sheet title={title} footer={<Foot problem={wrong}><Button data-autofocus={!children} onClick={close}>No</Button><Button variant={danger ? 'danger' : 'primary'} heldReason={working ?? held ?? null} onClick={press}><SteadyWords now={busy ? 'One moment…' : yes} all={[yes, 'One moment…']} /></Button></Foot>}>
      {/* The words are the window: above an empty body they left a strip with nothing between two lines. */}
      <div className={s.form}><p className={s.note}>{sub}</p>{children}</div>
    </Modal>
  )
  let window_: ReactNode = null
  const question = waits?.what === 'release' ? releaseQuestion(waits.asks, waits.ids) : null
  if (waits?.what === 'shipped') window_ = <ShippedWindow asks={waits.asks} rows={waits.rows} returnFocusTo={pressed('Mark shipped')} onClose={close} onDone={() => { close(); clear() }} />
  else if (waits && question) window_ = <WaitWindow {...question} returnFocusTo={pressed('Release')} busy={busy} problem={wrong} onClose={close} onYes={() => void release(waits.ids)} onLeave={question.rest && (() => void release(question.rest!))} />
  else if (asked) {
    const list = asked.ids
    if (asked.what === 'hold') {
      const clocks = rows.filter((row) => list.includes(row.id)).map((row) => row.shipBy?.at).filter((at): at is string => !!at).sort()
      window_ = <HoldWindow count={list.length} number={rows.find((row) => row.id === list[0])?.number ?? ''} who={null} shipBy={clocks[0] ?? null} noParcel={false} amazonLate={lateAtAmazon(rows.filter((row) => list.includes(row.id)))} busy={busy} problem={wrong} onClose={close} onHold={({ reason, until, note }) => void run(async () => {
        const answer = await act.holdMany(list, reason, until)
        if (note && answer.done) for (const id of list) await act.addNote(id, note)
        return told(answer, 'on hold', list.length, () => act.release(list))
      })} />
    } else if (asked.what === 'tag') {
      window_ = <TagWindow count={list.length} has={list.length === 1 ? (rows.find((row) => row.id === list[0])?.tags ?? []).map((t) => t.name) : []} busy={busy} problem={wrong} onClose={close} onTag={(name, on) => void run(async () => {
        const answer = await act.tagOrders(list, name, on)
        if (answer.error !== null) return answer.error
        const changed = answer.data.orders
        if (changed.length) done(`Tag “${name}” ${on ? 'on' : 'off'} ${plural(changed.length, 'order')}.`, async () => (await act.tagOrders(changed, name, !on)).error)
        else done(on ? `They have the tag “${name}” already.` : `None of them had the tag “${name}”.`)
        return null
      })} />
    } else if (asked.what === 'invoices') {
      window_ = once(`Make ${plural(n, 'invoice')}?`, 'Each takes the next number. That cannot be undone. An order that has one already keeps it.', 'Make them', () => void run(async () => {
        const answer = await act.makeInvoices(list)
        if (answer.error !== null) return answer.error
        const { newlyIssued, alreadyIssued, errors } = answer.data
        done([newlyIssued && `${plural(newlyIssued, 'invoice')} made`, alreadyIssued && `${alreadyIssued} had one`].filter(Boolean).join(', ') || 'No invoice was made.')
        if (errors.length) fail(`${plural(errors.length, 'order')} without: ${[...new Set(errors.map((one) => one.error))].slice(0, 3).join(' ')}`)
        return null
      }))
    } else if (asked.what === 'trash') {
      const open = rows.filter((row) => list.includes(row.id) && mustShip(row)).length
      window_ = once(`Move ${plural(n, 'order')} to the trash?`, `${open === n ? (n === 1 ? 'It must still ship.' : 'All of them must still ship.') : open ? `${plural(open, 'order')} of them must still ship.` : 'Some of them may still have to ship.'} In the trash no ship queue shows an order. You can put it back any time.`, 'Move to trash', () => void trash(list), true)
    } else if (asked.what === 'delete') {
      window_ = once(`Delete ${plural(n, 'order')} for good?`, 'Nobody can bring them back. An order younger than 7 years stays, with an invoice or a credit note 11. Nothing goes to the channels: they keep their own copy.', 'Delete for good', () => { if (phrase === PHRASE) void run(async () => { const answer = await act.deleteForGood(list); if (answer.error !== null) return answer.error; const stays = keptWords(answer.data.kept); if (answer.data.purged) done(`${plural(answer.data.purged, 'order')} deleted for good.`); if (stays) fail(stays); else if (!answer.data.purged) fail('Nothing was deleted: these orders are not in the trash any more.'); return null }) }, true, phrase === PHRASE ? null : `Type ${PHRASE} first`,
        <ConfirmPhraseField phrase={PHRASE} value={phrase} onChange={setPhrase} autoFocus />)
    }
  }
  return { buttons, windows: <>{window_}{labels && <LabelsWindow orders={labels} onClose={(done) => { setLabels(null); if (done) clear() }} />}</> }
}
