'use client'

/**
 * Outbound › FBA — the send window's Labels step (FBA v3 FW-33, boards F55 FbaSendLabels + F55 phone). Words and rules:
 * `sendLabelsModel.ts` (pure, tested); the run itself is the server's (FB-16).
 *
 *   useLabelRun   GET …/plans/:id/labels (the rows, the last run kept; no Amazon call) and the one write, POST …/labels
 *                 (keyed): one merged PDF, kept as proof, opened in a tab made inside the click, or saved as a file
 *   SendLabels    the run's table (a phone: one card a row), two previews and the note; printed: the banner on top
 *   ReprintAsk    the same labels again: everything, or one box (its box label and Heavy labels)
 *
 * Printing books nothing and changes no stock and no Amazon FBA quantity.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CircleCheck, Download, FileText, Info, Layers, Package, Printer, QrCode, RotateCcw } from 'lucide-react'

import type { FbaLabelKind, FbaLabelsView } from '@nexus/shared/fba-labels'
import type { FbaPlanView } from '@nexus/shared/fba-send'

import { Banner, Field, Listbox, Modal, SummaryTable } from '@/design-system/components'
import { LabelPreview } from '@/design-system/components/LabelPreview'
import { Button, Checkbox, Pill } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, commandKeyFor, sendCommand } from '@/lib/command-key'

import { refusalText } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'
import { NOTICES, writeOutcome } from '../fbaShipments'
import { useGet } from '../views/useGet'
import {
  LABELS_COPY, boxPreview, fullRun, isBuildAnswer, itemPreview, labelBoxes, labelRunRows, labelsNote, labelsSlot, partialWords, pickedRun, printedBanner, readLabelsView,
  type LabelRunRow,
} from './sendLabelsModel'
import s from './sendLabels.module.css'

const labelsUrl = (planId: string): string => `/api/fba/inbound/plans/${encodeURIComponent(planId)}/labels`

export interface LabelNotice { tone: 'success' | 'warning' | 'danger' | 'info'; title?: string; text: string; url?: string }
export interface LabelRun {
  view: FbaLabelsView | null
  error: string | null
  reload: () => void
  /** The run shown as printed: the last one that printed everything, as the server kept it. */
  printed: { at: string; labels: number; byName?: string | null } | null
  /** The rows left out of the next print (unticked). */
  left: ReadonlySet<FbaLabelKind>
  toggle: (kind: FbaLabelKind) => void
  busy: boolean
  notice: LabelNotice | null
  /** Build the run (the ticked rows; `all` = every row; or one box's labels) and open it, or save it as a file. True when
   *  the server built it. */
  print: (opts?: { boxId?: string | null; all?: boolean; as?: 'tab' | 'file'; what?: string }) => Promise<boolean>
  /** The last PDF again, no new run. */
  openLast: () => void
}

/** A kept file's address the browser can open: a `data:` address is refused at the top of a tab, so it becomes a blob. */
async function openable(url: string): Promise<string> {
  if (!url.startsWith('data:')) return url
  return URL.createObjectURL(await (await fetch(url)).blob())
}

async function saveFile(url: string, name: string): Promise<boolean> {
  try {
    const response = await fetch(url)
    if (!response.ok) return false
    const href = URL.createObjectURL(await response.blob())
    const a = document.createElement('a')
    a.href = href
    a.download = name
    a.click()
    setTimeout(() => URL.revokeObjectURL(href), 60_000)
    return true
  } catch { return false }
}

const newTab = () => (typeof window === 'undefined' ? null : window.open('', '_blank'))

export function useLabelRun({ planId, name, enabled, onPrinted }: {
  planId: string | null
  /** The plan's name, for the saved file. */
  name: string | null
  enabled: boolean
  /** A run was built: the window stays on Labels until "Next: ship & track". */
  onPrinted: () => void
}): LabelRun {
  const read = useGet<FbaLabelsView>(enabled && planId ? labelsUrl(planId) : null, readLabelsView)
  const [built, setBuilt] = useState<{ planId: string; view: FbaLabelsView } | null>(null)
  const [left, setLeft] = useState<ReadonlySet<FbaLabelKind>>(() => new Set())
  const toggle = useCallback((kind: FbaLabelKind) => setLeft((was) => { const next = new Set(was); if (!next.delete(kind)) next.add(kind); return next }), [])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<LabelNotice | null>(null)
  const current = useRef(planId)
  current.current = planId
  useEffect(() => { setNotice(null); setBusy(false); setBuilt(null); setLeft(new Set()) }, [planId])

  const mine = built && built.planId === planId ? built : null
  const view = mine?.view ?? read.data
  // A reprint of one box, or a print of some rows, leaves the plan printed (or not) as its last full run says.
  const printed = fullRun(view)

  const show = useCallback(async (url: string, win: Window | null, as: 'tab' | 'file') => {
    if (as === 'file') {
      if (!await saveFile(url, `fba-labels-${(name ?? 'plan').replace(/[^\w.-]+/g, '-')}.pdf`)) setNotice({ tone: 'info', text: 'The file could not be saved by itself. The labels are ready:', url: await openable(url) })
      return
    }
    const href = await openable(url)
    if (win && !win.closed) { win.opener = null; win.location.href = href }
    else setNotice({ tone: 'info', text: LABELS_COPY.blocked, url: href })
  }, [name])

  const print = useCallback<LabelRun['print']>(async ({ boxId = null, all = false, as = 'tab', what = 'Print' } = {}) => {
    if (!planId || busy) return false
    const kinds = boxId || all || !view ? null : pickedRun(view, left).kinds
    if (kinds?.length === 0) return false
    const here = () => current.current === planId
    setBusy(true); setNotice(null)
    const win = as === 'tab' ? newTab() : null
    const unknown = () => { win?.close(); if (here()) { const n = NOTICES.unknown(what); setNotice({ tone: 'warning', title: n.title, text: n.description }) } }
    try {
      const { response, body, conflict } = await sendCommand(commandKeyFor(labelsSlot(planId, boxId, kinds)), `${getBackendUrl()}${labelsUrl(planId)}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(boxId ? { boxIds: [boxId] } : kinds ? { kinds } : {}),
      })
      // STORAGE_OFF (503, no file store) is an answer from the server, not a lost one.
      const said = !!body && typeof body === 'object' && 'code' in body
      if (!said && writeOutcome(response.status, body) === 'unknown') { unknown(); return false }
      if (!response.ok || !isBuildAnswer(body)) {
        win?.close()
        if (here()) setNotice({ tone: 'danger', title: LABELS_COPY.failedTitle, text: conflict ? commandConflictMessage(conflict, 'print') : refusalText(response.status, body).message })
        return false
      }
      const run = body.printed
      if (here()) {
        setBuilt({ planId, view: body })
        if (!boxId) setLeft(new Set())
        onPrinted()
        if (boxId) setNotice({ tone: 'success', text: `${what}: done.` })
      }
      if (run?.url) await show(run.url, win, as)
      else { win?.close(); if (here()) setNotice({ tone: 'warning', text: 'The labels were made, but the server gave no file to open.' }) }
      return true
    } catch {
      unknown()
      return false
    } finally {
      if (here()) setBusy(false)
    }
  }, [planId, busy, view, left, onPrinted, show])

  const openLast = useCallback(() => {
    const url = fullRun(view)?.url ?? view?.printed?.url
    if (!url) { setNotice({ tone: 'warning', text: 'The server gave no file to open. Use Reprint… to make it again.' }); return }
    void show(url, newTab(), 'tab')
  }, [view, show])

  return { view, error: view ? null : read.error, reload: read.reload, printed, left, toggle, busy, notice, print, openLast }
}

const KIND_ICON: Readonly<Record<FbaLabelKind, ReactNode>> = {
  ITEM: <QrCode size={14} aria-hidden />,
  BOX: <Package size={14} aria-hidden />,
  BOX_CONTENT: <QrCode size={14} aria-hidden />,
  HEAVY: <AlertTriangle size={14} aria-hidden />,
  PALLET: <Layers size={14} aria-hidden />,
  BOL: <FileText size={14} aria-hidden />,
}
const COLUMNS = ['', 'Labels', 'Count', 'For', 'Printer', 'State'] as const

export function SendLabels({ run, plan, titles, narrow, now, heldReason, onReprint }: {
  run: LabelRun
  plan: FbaPlanView
  titles: Readonly<Record<string, string>>
  narrow: boolean
  now: number
  heldReason: string | null
  onReprint: (boxFirst: boolean) => void
}) {
  const { view, printed } = run
  const notice = run.notice && (
    <Banner tone={run.notice.tone} title={run.notice.title}>
      {run.notice.text} {run.notice.url && <a className="nds-cell-title-link" href={run.notice.url} target="_blank" rel="noopener noreferrer">{LABELS_COPY.openPdf}</a>}
    </Banner>
  )
  if (!view) {
    return run.error ? (
      <Banner tone="danger" title={LABELS_COPY.readTitle} action={<Button size="sm" onClick={run.reload}><RotateCcw size={13} aria-hidden /> Try again</Button>}>{run.error}</Banner>
    ) : <p className={s.note} role="status">{LABELS_COPY.reading}</p>
  }
  const rows = labelRunRows(view, plan, printed, now)
  const banner = printed ? printedBanner(view, printed, now) : null
  const held = heldReason ?? (run.busy ? LABELS_COPY.building : null)
  const some = partialWords(view, now)
  return (
    <div className={s.now}>
      {notice}
      {some && <p className={s.note}><Info size={13} aria-hidden /> {some}</p>}
      {banner && (
        <Banner tone="success" icon={<CircleCheck size={16} aria-hidden />} title={banner.title}
          action={narrow ? undefined : <Button size="sm" heldReason={held} onClick={() => onReprint(true)}><Printer size={13} aria-hidden /> {LABELS_COPY.reprintOne}</Button>}>
          {banner.text}
        </Banner>
      )}
      {banner && narrow && (
        <div className={s.pair}>
          <Button className={s.touch} heldReason={held} onClick={() => onReprint(true)}><Printer size={14} aria-hidden /> {LABELS_COPY.reprintOne}</Button>
          <Button className={s.touch} onClick={run.openLast}><Download size={14} aria-hidden /> {LABELS_COPY.pdf}</Button>
        </div>
      )}
      {narrow ? <RunCards rows={rows} printed={!!banner} /> : <RunTable rows={rows} left={run.left} onToggle={banner || run.busy ? null : run.toggle} />}
      {!banner && !narrow && <Previews view={view} plan={plan} titles={titles} />}
    </div>
  )
}

/** `onToggle` null = printed or printing: the boxes say what the run prints, and cannot be changed. */
function RunTable({ rows, left, onToggle }: { rows: readonly LabelRunRow[]; left: ReadonlySet<FbaLabelKind>; onToggle: ((kind: FbaLabelKind) => void) | null }) {
  return (
    <SummaryTable
      label="Labels to print"
      density="roomy"
      columns={COLUMNS}
      align={[undefined, undefined, 'right', undefined, undefined, undefined]}
      widths={['36px', '21%', '64px', undefined, '18%', '164px']}
      rows={rows.map((r) => ({
        id: r.id,
        cells: [
          r.prints && onToggle
            ? <Checkbox key="p" checked={!left.has(r.kind)} aria-label={`Print ${r.title}`} onChange={() => onToggle(r.kind)} />
            : <Checkbox key="p" checked={r.prints} readOnly aria-disabled aria-label={`Print ${r.title}`} onChange={() => {}} />,
          <span key="t" className={s.name}>{KIND_ICON[r.kind]}{r.title}</span>,
          <b key="n" className={s.count}>{r.count}</b>,
          <span key="f" className={s.for}>{r.forWords}{r.why && <span className="nds-summary-sub">{r.why}</span>}</span>,
          r.printer,
          r.state ? <Pill key="s" tone={r.state.tone}>{r.state.words}</Pill> : '—',
        ],
      }))}
    />
  )
}

/** The phone's run (F55 phone): one card a row; a row with nothing to print is one quiet line. Printed: the banner says it. */
function RunCards({ rows, printed }: { rows: readonly LabelRunRow[]; printed: boolean }) {
  if (printed) return null
  const none = rows.filter((r) => !r.state)
  return (
    <>
      <ul className={s.cards} aria-label="Labels to print">
        {rows.filter((r) => r.state).map((r) => (
          <li key={r.id} className={s.card}>
            <span className={s.cardTop}><span className={s.name}>{KIND_ICON[r.kind]}{r.title}</span><b className={s.count}>{r.count}</b></span>
            <span className={s.small}>{r.forWords}</span>
            <span className={s.small}>{r.printer}</span>
            {r.why && <span className={s.small}>{r.state && <Pill tone={r.state.tone}>{r.state.words}</Pill>} {r.why}</span>}
          </li>
        ))}
      </ul>
      {none.map((r) => <p key={r.id} className={s.note}><Info size={13} aria-hidden /> {`${r.title}: ${r.forWords.charAt(0).toLowerCase()}${r.forWords.slice(1)}.`}</p>)}
    </>
  )
}

function Previews({ view, plan, titles }: { view: FbaLabelsView; plan: FbaPlanView; titles: Readonly<Record<string, string>> }) {
  const item = itemPreview(view, titles)
  const box = boxPreview(view, plan)
  return (
    <div className={s.previews}>
      {item && <div className={s.item}><LabelPreview layout={item} /></div>}
      {box && <div className={s.box}><LabelPreview layout={box} /></div>}
      <p className={s.note}><Info size={13} aria-hidden /> {labelsNote(view)}</p>
    </div>
  )
}

const ALL = 'all'
/** "Reprint one box" / "Reprint…": one dialog. The PDF opens in a new tab, as Print all's does. */
export function ReprintAsk({ run, plan, boxFirst, heldReason, onClose }: { run: LabelRun; plan: FbaPlanView; boxFirst: boolean; heldReason: string | null; onClose: () => void }) {
  const boxes = useMemo(() => labelBoxes(plan, run.view), [plan, run.view])
  const total = run.view?.totals.labels ?? 0
  const [pick, setPick] = useState<string>(boxFirst && boxes[0] ? boxes[0].boxId : ALL)
  const box = boxes.find((b) => b.boxId === pick) ?? null
  const label = box ? `Reprint box ${box.n}` : 'Reprint all'
  const working = run.busy ? LABELS_COPY.building : null
  return (
    <Modal open size="sm" title="Reprint" subtitle="The same labels again, as one PDF. Nothing changes at Amazon." closeHeld={working} onClose={onClose}
      footer={(
        <>
          <Button className={s.touch} data-autofocus heldReason={working} onClick={onClose}>Cancel</Button>
          <Button className={s.touch} variant="primary" heldReason={working ?? heldReason}
            onClick={() => void run.print({ boxId: box?.boxId ?? null, all: true, what: label }).then((ok) => { if (ok) onClose() })}>
            <Printer size={14} aria-hidden /> {label}
          </Button>
        </>
      )}>
      {run.notice && run.notice.tone !== 'success' && <Banner tone={run.notice.tone} title={run.notice.title}>{run.notice.text}</Banner>}
      <Field label="Labels" hint={box?.heavy ? 'With its two Heavy labels.' : undefined}>
        <Listbox ariaLabel="Labels to reprint" value={pick} onChange={setPick}
          options={[{ value: ALL, label: `Everything · ${total.toLocaleString('en-GB')} labels` }, ...boxes.map((b) => ({ value: b.boxId, label: b.words }))]} />
      </Field>
    </Modal>
  )
}
