'use client'

import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { Maximize2, Paperclip, Pencil, Plus, Send, Trash2, Undo2, X } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Spinner } from '@nexus/ui/primitives'
import { Combobox, Textarea } from '../../i18n/ds-parts'
import type { Locale } from '../../i18n/locales'
import type { Translate } from '../../i18n/messages'
import { NotSavedWindow } from '../../lines-grid/draft/NotSavedWindow'
import { useSettledLines } from '../../lines-grid/draft/use-settled-lines'
import type { LinesGridDoor } from '../../lines-grid/view/LinesGrid'
import { windowKeyOf } from '../../window-shell/model'
import { WindowShell, type WindowAct } from '../../window-shell/view/WindowShell'
import { say, type Door } from '../model'
import { refusalWordsOf } from '../refusals'
import { caseNameOf } from '../view/ReturnsGridCells'
import { AddFromOrdersWindow } from './AddFromOrdersWindow'
import type { CustomerOption } from './api'
import { NEW_LIMITS, PHOTO_ACCEPT, draftHasWork, seededPickOf, sendHeld, stepsAfter, unanswered, withCustomer, withItems, type Refusal, type Step } from './model'
import type { FailedStep } from './send'
import type { ReturnDraftDesk } from './use-return-draft'
import { newIdempotencyKey } from '../../api/client'

/**
 * s4 (N29) — "New return or claim" around its rows (design `s4-new-window`): the head says where the draft is kept, then the customer (the
 * office), the reference, the message and the photos of the whole case; the rows are the host's (`lines`); the foot holds Discard, which
 * asks once, and the ONE Send. Closing keeps all of it. A case that was made while something did not arrive stays here with the list of what is
 * left and "Send the rest again"; its rows are changed in the sheet from then on. A Send without an answer says that it may have arrived, and
 * the draft stands still until Send is pressed again or the person chooses to change it, warned once. Draws what the desk holds; it writes only through it.
 */

/** What the window gives its rows. */
export interface NewLinesHost {
  readonly door: Door
  readonly desk: ReturnDraftDesk
  readonly seesPrices: boolean
  readonly t: Translate
  readonly locale: Locale
  /** Why no row changes now, in words: it is being sent, or the case is made; null: they change. */
  readonly held: string | null
  /** Why "Add from orders…" waits (the office has no customer yet). */
  readonly ordersHeld: string | null
  readonly onAddFromOrders: () => void
  /** Photos for one row; the window says which ones it did not take. */
  readonly onPhotos: (rowKey: string, files: readonly File[]) => void
  /** The grid's doors: its "Add rows" for a phone's foot, and the cells that are not saved before the window sends or leaves. */
  readonly onDoor: (door: LinesGridDoor | null) => void
}

/** The office's customers; 'none': this person may not see them. */
export type CustomersRead = readonly CustomerOption[] | 'reading' | 'failed' | 'none'

export interface NewReturnFrameProps {
  readonly door: Door
  readonly desk: ReturnDraftDesk
  readonly seesPrices: boolean
  readonly offline: boolean
  readonly t: Translate
  readonly locale: Locale
  readonly customers: CustomersRead
  readonly onCustomersAgain: () => void
  readonly small: boolean
  readonly onSmall: (small: boolean) => void
  /** An order's line opened the window: its items are offered at once. */
  readonly seedOrderId: string | null
  readonly onSeeded: () => void
  readonly lines: (host: NewLinesHost) => ReactNode
  readonly onClose: () => void
  readonly onSent: (sent: { readonly id: string; readonly number: string }) => void
}

/** More of them are said as a number. */
const NAMED = 5

/** What did not arrive, one line each: the photo's name or the row of the amount, and why when the last try said so. */
export function restLines(steps: readonly Step[], failed: readonly FailedStep[], rowOf: (key: string) => number, words: { readonly door: Door; readonly t: Translate; readonly locale: Locale }): string[] {
  const same = (one: Step, other: Step) => (one.kind === 'file' && other.kind === 'file' ? one.file.id === other.file.id : one.kind === 'amount' && other.kind === 'amount' && one.row.key === other.row.key)
  const said = steps.slice(0, NAMED).map((step) => {
    const name = step.kind === 'file' ? `“${step.file.name}”` : words.t('new.window.amountOf', { row: rowOf(step.row.key) })
    const why = failed.find((entry) => same(entry.step, step))
    return why ? `${name}: ${say(refusalWordsOf(why.error, words.door), words.locale)}` : name
  })
  return steps.length > NAMED ? [...said, words.t('new.window.more', { count: steps.length - NAMED })] : said
}

export function NewReturnFrame(props: NewReturnFrameProps): ReactElement {
  const { door, desk, offline, t, locale, small, onSmall, onClose, seedOrderId, onSeeded } = props
  const { draft, sending, delivered } = desk
  const [asking, setAsking] = useState<'discard' | 'change' | null>(null)
  const [picking, setPicking] = useState<{ readonly find: string } | null>(null)
  const [refused, setRefused] = useState<readonly Refusal[]>([])
  const [addRows, setAddRows] = useState<(() => void) | null>(null)
  const { onDoor: settles, settled, ask: notSaved } = useSettledLines()
  const grid = useRef<LinesGridDoor | null>(null)
  const onDoor = useCallback(
    (next: LinesGridDoor | null) => {
      grid.current = next
      settles(next)
      setAddRows(() => next?.addLines ?? null)
    },
    [settles],
  )

  const refusal = (entry: Refusal) => t(`new.${entry.key}`, entry.params)
  const rest = stepsAfter(draft)
  const made = draft.sent !== null
  const open = unanswered(draft) && sending === null
  const rows = draft.rows.length
  const work = draftHasWork(draft)
  const missing = made || open ? null : sendHeld(door, draft, desk.reasons)
  const held = offline ? t('new.window.offline') : !desk.ready ? t('new.window.opening') : missing ? refusal(missing) : null
  const linesHeld = sending ? t('new.window.sendingNow') : made ? t('new.window.changeInSheet') : open ? t('new.window.sendAgainFirst') : null

  // Opened from an order's line: its items as soon as what was delivered is read (a failed read: the picker says so); nothing of
  // that order delivered: no picker, the first row waits for the person's own words (seededPickOf).
  const deliveredState = delivered.state
  useEffect(() => {
    if (seedOrderId === null || !desk.ready || deliveredState === 'reading') return
    const seeded = seededPickOf(delivered.state === 'ready' ? delivered.items : null, seedOrderId)
    if (seeded) setPicking({ find: seeded.label ? say(seeded.label, locale) : '' })
    onSeeded()
  }, [delivered, deliveredState, desk.ready, locale, onSeeded, seedOrderId])

  const addPhotos = (rowKey: string | null, files: readonly File[]) => {
    if (files.length === 0 || linesHeld !== null) return
    void desk.addPhotos(rowKey, files).then(setRefused)
  }
  // A typed cell ends first, and one that was refused is said: the person goes on without it, or goes back to it.
  const waits = useRef<Refusal | null>(null)
  waits.current = missing
  const send = async () => {
    if (!made && !open) {
      if (!(await settled('send'))) return
      if (waits.current) return grid.current?.say(refusal(waits.current))
    }
    setRefused([])
    const outcome = await desk.send()
    if (outcome === null) return
    props.onSent({ id: outcome.sent.id, number: outcome.sent.number })
    if (outcome.left === 0) onClose()
  }
  // In a cell the grid takes Enter for itself, so ⌘ Enter is read before it: the cell being typed ends, then the case goes.
  const sendKey = (event: KeyboardEvent) => {
    const held = offline || !desk.ready ? 'held' : null
    if (windowKeyOf(event.nativeEvent, { acts: asking === null && picking === null, held, busy: sending !== null }) !== 'act') return
    event.preventDefault()
    event.stopPropagation()
    void send()
  }
  const discard = async () => {
    setAsking(null)
    setRefused([])
    await desk.discard()
    onClose()
  }

  const close = () => void settled('close').then((go) => (go ? onClose() : undefined))
  const makeSmall = () => void settled('close').then((go) => (go ? onSmall(true) : undefined))

  const keptWords = t(`new.window.kept.${desk.kept}`)
  const reopen = () => {
    desk.reopen()
    setAsking(null)
  }
  const sendAct = (words: string, why: string | null): WindowAct => ({ words, icon: <Send size={14} aria-hidden />, onAct: () => void send(), held: why, busy: sending !== null })
  const actNow = (): WindowAct => {
    if (asking === 'change') return { words: t('new.window.change'), icon: <Pencil size={14} aria-hidden />, onAct: reopen }
    if (asking === 'discard') return { words: t('new.window.discard'), icon: <Trash2 size={14} aria-hidden />, danger: true, onAct: () => void discard() }
    if (made) return sendAct(t('new.window.sendRest'), offline ? t('new.window.offline') : null)
    if (open) return sendAct(t('new.window.sendAgain'), held)
    return sendAct(rows === 0 ? t(`new.window.sendNone.${door}`) : t(`new.window.send.${door}`, { count: rows }), held)
  }
  const before = asking ? (
    <Button size="sm" onClick={() => setAsking(null)}>
      <Undo2 size={14} aria-hidden /> {t('new.window.keep')}
    </Button>
  ) : made ? (
    // The case stands: only what did not arrive leaves this device.
    <Button size="sm" heldReason={sending ? t('new.window.sendingNow') : null} onClick={() => void discard()}>
      {t('new.window.leaveOut')}
    </Button>
  ) : (
    <>
      {open && (
        <Button size="sm" onClick={() => setAsking('change')}>
          <Pencil size={14} aria-hidden /> {t('new.window.change')}
        </Button>
      )}
      <Button size="sm" heldReason={sending ? t('new.window.sendingNow') : null} onClick={() => (work || open ? setAsking('discard') : close())}>
        {t('new.window.discard')}
      </Button>
    </>
  )
  // A phone's foot holds "Add rows" and Send only: its Discard (or "Leave them out") stands at the end of the window.
  const more = asking ? (
    <strong className="fw-rgr-new-asks" role="alert">
      {t(asking === 'change' ? 'new.window.changeAsk' : open ? 'new.window.discardAskOpen' : 'new.window.discardAsk')}
    </strong>
  ) : sending ? (
    <span role="status">{sending.of === 0 ? t('new.window.sendingCase') : t('new.window.sending', { done: sending.done, of: sending.of })}</span>
  ) : made ? null : (
    <span className="fw-prs-muted">{t(`new.window.foot.${door}`)}</span>
  )

  return (
    <>
      <WindowShell
        open={!small}
        size="full"
        icon={null}
        onClose={asking ? () => setAsking(null) : close}
        closeHeld={sending ? t('new.window.sendingNow') : null}
        title={t('new.window.title')}
        subtitle={desk.kept === 'failed' ? <span role="alert">{keptWords}</span> : keptWords}
        headChip={
          <Button size="sm" variant="quiet" className="fw-rgr-new-smallbtn" onClick={makeSmall}>
            {t('new.window.small')}
          </Button>
        }
        leave={false}
        more={more}
        before={before}
        beside={
          !asking && addRows ? (
            <Button size="sm" variant="secondary" className="fw-rgr-new-addrows" onClick={addRows}>
              <Plus size={14} aria-hidden /> {t('new.window.addRows')}
            </Button>
          ) : undefined
        }
        act={actNow()}
      >
        <NewReturnBody
          {...props}
          held={linesHeld}
          refused={[...desk.lost, ...refused].map(refusal)}
          noAnswer={open}
          rest={made ? { name: caseNameOf({ kind: 'RETURN', number: draft.sent!.number }, t), count: rest.length, lines: restLines(rest, desk.failed, (key) => draft.rows.findIndex((row) => row.key === key) + 1, { door, t, locale }) } : null}
          onPhotos={addPhotos}
          onAddFromOrders={() => setPicking({ find: '' })}
          onDoor={onDoor}
          onKey={sendKey}
          end={asking ? null : before}
        />
      </WindowShell>
      <NotSavedWindow ask={notSaved} />
      {picking && !small && (
        <AddFromOrdersWindow
          door={door}
          t={t}
          locale={locale}
          delivered={delivered}
          rows={draft.rows}
          find={picking.find}
          onAgain={desk.readAgain}
          onAdd={(items) => {
            desk.edit((now) => withItems(now, items, newIdempotencyKey))
            setPicking(null)
          }}
          onClose={() => setPicking(null)}
        />
      )}
      {small && (
        <div className="fw-rgr-small" role="dialog" aria-label={t('new.window.smallLabel')}>
          <button type="button" className="fw-rgr-small-open" aria-label={t('new.window.openSmall')} onClick={() => onSmall(false)}>
            <strong>{t('new.window.title')}</strong>
            <small>{rows === 0 ? keptWords : `${t('new.window.rows', { count: rows })} · ${keptWords}`}</small>
          </button>
          <Button size="sm" variant="quiet" className="icon" aria-label={t('new.window.openSmall')} title={t('new.window.openSmall')} onClick={() => onSmall(false)}>
            <Maximize2 size={14} aria-hidden />
          </Button>
          <Button size="sm" variant="quiet" className="icon" aria-label={t('new.window.closeSmall')} title={t('new.window.closeSmall')} heldReason={sending ? t('new.window.sendingNow') : null} onClick={onClose}>
            <X size={14} aria-hidden />
          </Button>
        </div>
      )}
    </>
  )
}

interface BodyProps extends Omit<NewReturnFrameProps, 'onClose' | 'onSent' | 'onSmall' | 'small' | 'seedOrderId' | 'onSeeded'> {
  readonly held: string | null
  readonly refused: readonly string[]
  /** The last Send had no answer. */
  readonly noAnswer: boolean
  readonly rest: { readonly name: string; readonly count: number; readonly lines: readonly string[] } | null
  readonly onPhotos: (rowKey: string | null, files: readonly File[]) => void
  readonly onAddFromOrders: () => void
  readonly onDoor: NewLinesHost['onDoor']
  /** A key in the rows, before the grid has it (⌘ Enter sends). */
  readonly onKey?: (event: KeyboardEvent) => void
  /** A phone: what the foot has no room for. */
  readonly end: ReactNode
}

/** The window's body (exported for the tests: a server render draws no dialog). */
export function NewReturnBody({ door, desk, seesPrices, offline, t, locale, customers, onCustomersAgain, lines, held, refused, noAnswer, rest, onPhotos, onAddFromOrders, onDoor, onKey, end }: BodyProps): ReactElement {
  const { draft } = desk
  const [over, setOver] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const still = held !== null
  const holdsFiles = (event: DragEvent) => !still && Array.from(event.dataTransfer.types).includes('Files')

  if (!desk.ready)
    return (
      <p className="fw-rgr-from-say" role="status">
        <Spinner size={14} /> {t('new.window.opening')}
      </p>
    )
  return (
    <div
      className={over ? 'fw-rgr-newbody is-drop' : 'fw-rgr-newbody'}
      onDragOver={(event) => {
        if (!holdsFiles(event)) return
        event.preventDefault()
        setOver(true)
      }}
      onDragLeave={(event) => (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget) ? undefined : setOver(false))}
      onDrop={(event) => {
        setOver(false)
        // A row's own photo cell took the drop already.
        if (event.defaultPrevented || !holdsFiles(event)) return
        event.preventDefault()
        onPhotos(null, Array.from(event.dataTransfer.files))
      }}
    >
      {offline && <Banner tone="warning" title={t('new.window.offline')} />}
      {noAnswer && (
        <Banner tone="warning" title={t('new.window.noAnswer')}>
          {t(`new.window.noAnswerBody.${door}`)}
        </Banner>
      )}
      {desk.refusal && <Banner tone="danger" title={say(desk.refusal, locale)} />}
      {rest && (
        <Banner tone="warning" title={t(`new.window.rest.${door}`, { name: rest.name, count: rest.count })}>
          <ul className="fw-rgr-new-rest">
            {rest.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Banner>
      )}
      {refused.length > 0 && (
        <Banner tone="warning" title={t('new.window.notAdded')}>
          {[...new Set(refused)].join(' ')}
        </Banner>
      )}
      <div className="fw-rgr-new-fields">
        {door === 'office' && <CustomerField desk={desk} t={t} customers={customers} onAgain={onCustomersAgain} still={still} />}
        <Field className="fw-rgr-field-ref" label={t(`new.window.ref.${door}`)}>
          <Input data-autofocus={door === 'portal' || undefined} value={draft.yourRef} maxLength={NEW_LIMITS.ref} disabled={still} onChange={(event) => desk.edit((now) => ({ ...now, yourRef: event.target.value }))} />
        </Field>
        <Field className="fw-rgr-field-note" label={t(`new.window.message.${door}`)}>
          <Textarea value={draft.message} rows={2} honourRows maxLength={door === 'office' ? NEW_LIMITS.internal : NEW_LIMITS.message} disabled={still} onChange={(event) => desk.edit((now) => ({ ...now, message: event.target.value }))} />
        </Field>
        <div className="fw-rgr-new-attach" role="group" aria-label={t('new.window.files')}>
          {draft.files.map((entry) => (
            <span key={entry.id} className="fw-rgr-new-chip">
              <Paperclip size={13} aria-hidden /> <span className="fw-prs-ell">{entry.name}</span>
              {!still && (
                <button type="button" className="fw-rgr-new-chip-x" aria-label={t('new.window.takeOff', { name: entry.name })} title={t('new.window.takeOff', { name: entry.name })} onClick={() => desk.dropPhoto(entry.id)}>
                  <X size={12} aria-hidden />
                </button>
              )}
            </span>
          ))}
          <Button size="sm" variant="quiet" heldReason={held} title={t('new.window.attachTip')} onClick={() => file.current?.click()}>
            <Paperclip size={14} aria-hidden /> {t('new.window.attach')}
          </Button>
          <input
            ref={file}
            type="file"
            hidden
            multiple
            accept={PHOTO_ACCEPT}
            onChange={(event) => {
              onPhotos(null, Array.from(event.target.files ?? []))
              // The same photo may be picked again.
              event.target.value = ''
            }}
          />
        </div>
      </div>
      <section className="fw-rgr-new-lines" aria-label={t('new.window.linesLabel')} onKeyDownCapture={onKey}>
        {lines({ door, desk, seesPrices, t, locale, held, ordersHeld: door === 'office' && draft.customer === null ? t('new.needs.customer') : null, onAddFromOrders, onPhotos, onDoor })}
      </section>
      {end && <div className="fw-rgr-new-phoneend">{end}</div>}
    </div>
  )
}

function CustomerField({ desk, t, customers, onAgain, still }: { readonly desk: ReturnDraftDesk; readonly t: Translate; readonly customers: CustomersRead; readonly onAgain: () => void; readonly still: boolean }) {
  const { draft } = desk
  const sold = draft.rows.some((row) => row.item?.kind === 'SOLD')
  // A window for a new return begins with whose it is: the cursor stands there once the customers are read, unless the person is somewhere already.
  const asks = !still && typeof customers !== 'string' && draft.customer === null
  useEffect(() => {
    const at = document.activeElement
    if (asks && !(at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement || at?.closest('.ag-root'))) document.querySelector<HTMLInputElement>('input[aria-labelledby="fw-rgr-new-customer"]')?.focus()
  }, [asks])
  return (
    <Field
      className="fw-rgr-field-customer"
      label={<span id="fw-rgr-new-customer">{t('new.window.customer')}</span>}
      hint={customers === 'none' ? t('new.window.customers.none') : !still && sold && draft.customer !== null ? t('new.window.customers.takes') : undefined}
      error={
        customers === 'failed' ? (
          <span role="alert">
            {t('new.window.customers.failed')}{' '}
            <Button size="sm" onClick={onAgain}>
              {t('new.pick.again')}
            </Button>
          </span>
        ) : undefined
      }
    >
      {still || typeof customers === 'string' ? (
        <Input aria-labelledby="fw-rgr-new-customer" readOnly disabled value={draft.customer?.name ?? ''} placeholder={customers === 'reading' ? t('new.window.customers.reading') : undefined} />
      ) : (
        <Combobox
          labelledBy="fw-rgr-new-customer"
          options={customers.map((entry) => ({ value: entry.id, label: `${entry.code} · ${entry.name}` }))}
          value={draft.customer?.id ?? ''}
          placeholder={t('new.window.customers.find')}
          onChange={(id) => {
            const found = customers.find((entry) => entry.id === id)
            desk.edit((now) => withCustomer(now, found ? { id: found.id, name: found.name } : null))
          }}
        />
      )}
    </Field>
  )
}
