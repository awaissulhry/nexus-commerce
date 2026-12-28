'use client'

/**
 * ISR v2 IN-12 — the Quality check row window (boards I32RowWindow, I32bPhotoViewer, I33States).
 *
 * A row opens THE shipment window (`_window/ShipmentWindow`, the same as on Arrivals) on its line:
 * `?shipment=<id>&line=<itemId>&tab=` (`QC_ROW_WINDOW`). On this page it is mounted here instead of the shell's host, so
 * there is one window, never two; without `line` (the Decided tab's shipment links) it is the plain window.
 *
 *   lead     "3 units of GALE-JKT-BLK-L wait for a decision" · "2 held · 1 failed · held 5 d, since 9 Dec. Close short
 *            stays refused until they are decided." · Decide below
 *   Lines    the shipment's lines (Line · Expected · Received · QC split · QC), the line marked; Receipts of the line;
 *            beside them the line's decide pane: the split, Held n / Failed n each with − n + · Pass n · Scrap n…, Add
 *            problem…, Open in Quality check, the lot and bin Pass books, Photos + Add photo, the QC note, Decisions on
 *            this line.
 *   walk     ▲▼ and J / K walk the QC rows on show ("On hold · 3 of 5"), not the shipment list; Esc gives the focus back
 *            to the row.
 *   writes   the page's own (no second path): Pass n of held units is the row's Pass (`onPass`, one key per tap and
 *            count); Pass of failed units, Scrap… and Change lot or bin open THE Pass / Scrap dialog (`onDecide`).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Check, ImagePlus, Minus, Plus, TriangleAlert, Trash2 } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Thumbnail, useNarrow } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Button, Input, Pill, Tag } from '@/design-system/primitives'
import { getBackendUrl } from '@/lib/backend-url'
import { WindowHost, type WindowView } from '../../_area/window/WindowHost'
import { Product } from '../_window/linesTab'
import { ShipmentWindow, type WindowLinePart } from '../_window/ShipmentWindow'
import { lineUnits, receiptRows, type WindowShipment, type WindowTab } from '../_window/windowModel'
import {
  QC_ROW_WINDOW, clampTake, claimedIn, lineDecidedUrl, lineDecisions, passBooksWords, waitLead, walkIds,
  type DecidedAnswer, type QcBucket, type QcRow,
} from './qcModel'
import s from './qc.module.css'

export type QcWindowNote = { tone: 'success' | 'warning' | 'danger'; title: string; text?: string; reload?: boolean } | null

export interface QcRowWindowProps {
  /** The rows on show (the tab, filtered, every page): what ▲▼ walk. */
  rows: readonly QcRow[]
  /** Every waiting row (a line of the other tab still decides here). */
  allRows: readonly QcRow[]
  /** The walk's name: "On hold", "Failed". */
  walkName: string
  now: number
  /** Why deciding is held (no permission, saving…); null = it can. */
  held: string | null
  /** Show another row's line (the address keeps the window's tab). */
  goRow: (row: Pick<QcRow, 'id' | 'shipmentId'>) => void
  /** Pass n held units of the row at once (the row's Pass, its own key per tap and count). */
  onPass: (row: QcRow, take: number) => void
  /** THE Pass / Scrap dialog over the window. */
  onDecide: (d: { kind: 'pass' | 'scrap'; bucket: QcBucket; row: QcRow; take?: number; editPlace?: boolean }) => void
  onPhotos: (row: QcRow, index: number) => void
  onAddPhoto: (row: QcRow) => void
  /** Why Add photo is held (no photo storage, no permission); null = it can. */
  photoHeld: string | null
  /** The page's answer to the last decision, shown in the window while it is open. */
  note: QcWindowNote
  onDismissNote: () => void
  onReloadNote: () => void
}

const api = (path: string) => `${getBackendUrl()}${path}`

export function QcRowWindow(props: QcRowWindowProps) {
  return (
    <WindowHost
      spec={QC_ROW_WINDOW}
      render={(view) => (view.extras.line
        ? <LineWindow {...props} view={view} line={view.extras.line} />
        : <ShipmentWindow shipmentId={view.id} tab={view.tab} onGo={view.go} onTab={view.goTab} onClose={view.close} />)}
    />
  )
}

function LineWindow({ view, line, rows, allRows, walkName, now, goRow, ...pane }: QcRowWindowProps & { view: WindowView; line: string }) {
  const row = allRows.find((r) => r.id === line) ?? null
  const paneId = useId()

  // ▲▼: the rows on show; a line just decided keeps its place while its window is open.
  const before = useRef<string[]>([])
  const ids = useMemo(() => walkIds(before.current, rows.map((r) => r.id), line), [rows, line])
  before.current = ids
  const rowsRef = useRef(allRows)
  rowsRef.current = allRows
  const shipmentId = view.id
  const onGo = useCallback((id: string) => {
    const r = rowsRef.current.find((x) => x.id === id)
    // A line that left the list (decided) is still on this shipment: the window stays on it.
    goRow(r ?? { id, shipmentId })
  }, [goRow, shipmentId])

  // Esc: the focus back to the row (its product link in the grid or card); else the row's shipment link.
  const returnFocusTo = useCallback(() => (
    document.querySelector<HTMLElement>(`[data-qc-line="${CSS.escape(line)}"]`)
  ), [line])

  // Decisions on this line: Decided, filtered to its SKU (read again after each decision on it).
  // The line's SKU stays known after its row left the list (all decided): its decisions still show.
  const lastSku = useRef<{ line: string; sku: string } | null>(null)
  if (row) lastSku.current = { line, sku: row.sku }
  const sku = row?.sku ?? (lastSku.current?.line === line ? lastSku.current.sku : null)
  const [decided, setDecided] = useState<{ sku: string; items: DecidedAnswer['items'] } | null>(null)
  const sig = row ? `${row.held}:${row.failed}` : 'gone'
  useEffect(() => {
    if (!sku) return
    const ctrl = new AbortController()
    void fetch(api(lineDecidedUrl(sku)), { cache: 'no-store', signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: DecidedAnswer | null) => { if (b) setDecided({ sku, items: b.items }) })
      .catch(() => { /* the pane says "Not read" */ })
    return () => ctrl.abort()
  }, [sku, sig])

  const part = useMemo<WindowLinePart>(() => ({
    walk: { ids, current: line, onGo, name: walkName },
    lead: (data) => {
      const l = data.items.find((x) => x.id === line)
      const w = waitLead(row, l?.sku ?? row?.sku ?? 'this line', now)
      return (
        <Banner tone={w.tone} title={w.title}
          action={w.tone === 'warning' ? <Button size="sm" variant="primary" onClick={() => document.getElementById(paneId)?.focus()}>Decide below</Button> : undefined}>
          {w.text}
        </Banner>
      )
    },
    lines: (data, onTab) => (
      <QcLines data={data} line={line} row={row} allRows={allRows} goRow={goRow} paneId={paneId} now={now}
        decided={decided && decided.sku === sku ? lineDecisions(decided.items, line, now) : null}
        onProblem={() => onTab('problems' as WindowTab)} onBack={view.close} {...pane} />
    ),
    returnFocusTo,
  }), [ids, line, onGo, walkName, row, now, paneId, allRows, goRow, decided, sku, view.close, returnFocusTo, pane])

  return <ShipmentWindow shipmentId={shipmentId} line={part} tab={view.tab} onGo={view.go} onTab={view.goTab} onClose={view.close} />
}

type PaneProps = Pick<QcRowWindowProps, 'held' | 'onPass' | 'onDecide' | 'onPhotos' | 'onAddPhoto' | 'photoHeld' | 'note' | 'onDismissNote' | 'onReloadNote'>

function QcLines({ data, line, row, allRows, goRow, paneId, now, decided, onProblem, onBack, ...pane }: PaneProps & {
  data: WindowShipment; line: string; row: QcRow | null; allRows: readonly QcRow[]; goRow: QcRowWindowProps['goRow']
  paneId: string; now: number; decided: string[] | null; onProblem: () => void; onBack: () => void
}) {
  const narrow = useNarrow()
  const l = data.items.find((x) => x.id === line) ?? null
  const receipts = useMemo(() => receiptRows(data, now).filter((r) => r.itemId === line), [data, now, line])
  const decide = <DecidePane paneId={paneId} sku={l?.sku ?? row?.sku ?? 'This line'} row={row} decided={decided} onProblem={onProblem} onBack={onBack} {...pane} />
  return (
    <div className={narrow ? s.winStack : s.winTwo}>
      {narrow && decide}
      <div className={s.winStack}>
        <GridDensityProvider value="compact">
          <div className={s.winScroll}>
            <div role="table" aria-label="Lines" className={s.winTable}>
              <div role="row" className={`${s.winTr} ${s.winLineRow} ${s.winTh}`}>
                <span role="columnheader">Line</span>
                <span role="columnheader" className={s.right}>Expected</span>
                <span role="columnheader" className={s.right}>Received</span>
                <span role="columnheader">QC split</span>
                <span role="columnheader">QC</span>
              </div>
              {data.items.map((x) => {
                const u = lineUnits(x)
                const wait = u.held + u.failed
                const other = allRows.find((r) => r.id === x.id)
                const split = [`${u.good} good`, u.held ? `${u.held} held` : null, u.failed ? `${u.failed} failed` : null].filter(Boolean).join(' · ')
                return (
                  <div key={x.id} role="row" className={`${s.winTr} ${s.winLineRow}`} data-current={x.id === line ? 'true' : undefined} aria-current={x.id === line ? 'true' : undefined}>
                    <span role="cell"><Product line={x} /></span>
                    <span role="cell" className={s.right}>{x.quantityExpected}</span>
                    <span role="cell" className={s.right}>{x.quantityReceived}</span>
                    <span role="cell" className={s.splitCell}>
                      <StageBar variant="meter" size="sm" label={`${x.sku} quality split`} max={Math.max(1, x.quantityReceived)}
                        segments={[
                          { id: 'good', label: 'good', value: u.good, tone: 'good' },
                          { id: 'held', label: 'held', value: u.held, tone: 'warn' },
                          { id: 'failed', label: 'failed', value: u.failed, tone: 'bad' },
                        ]}
                        words={<span className="nds-vh">{split}</span>} wordsText={split} />
                      <span className={s.muted}>{split}</span>
                    </span>
                    <span role="cell">
                      {wait > 0 ? (
                        x.id === line ? <Pill tone="warning" dot size="sm">Deciding {wait}</Pill>
                          : other ? <Button size="sm" variant="tonal" onClick={() => goRow(other)} title={`Decide the ${wait} units of ${x.sku}`}>Decide {wait}</Button>
                            : <Pill tone="warning" dot size="sm">{wait} to decide</Pill>
                      ) : x.quantityReceived < x.quantityExpected ? <Tag tone="neutral">{x.quantityExpected - x.quantityReceived} short</Tag>
                        : <span className={s.muted}>Done</span>}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </GridDensityProvider>
        <h3 className={s.winHead}>Receipts of {l?.sku ?? 'this line'}</h3>
        {receipts.length === 0 ? <p className={s.para}>No receipts on this line yet.</p> : (
          <GridDensityProvider value="compact">
            <div className={s.winScroll}>
              <div role="table" aria-label={`Receipts of ${l?.sku ?? 'this line'}`} className={s.winTable}>
                <div role="row" className={`${s.winTr} ${s.winReceiptRow} ${s.winTh}`}>
                  <span role="columnheader">When</span>
                  <span role="columnheader">Who</span>
                  <span role="columnheader" className={s.right}>Qty</span>
                  <span role="columnheader">QC</span>
                  <span role="columnheader">Lot · bin</span>
                  <span role="columnheader">Stock</span>
                </div>
                {receipts.map((r) => (
                  <div key={r.id} role="row" className={`${s.winTr} ${s.winReceiptRow}`}>
                    <span role="cell">{r.when}</span>
                    <span role="cell" className={s.cut} title={r.who}>{r.who}</span>
                    <span role="cell" className={s.right}>{r.qty}</span>
                    <span role="cell"><Tag tone={r.qc.tone}>{r.qc.word}</Tag></span>
                    <span role="cell">{r.lot ?? '—'} · {r.bin}</span>
                    <span role="cell">{r.movement.kind === 'link' ? <span title={`Stock movement ${r.movement.id}`}>Movement {r.qty}</span> : <span className={s.muted}>{r.movement.words}</span>}</span>
                  </div>
                ))}
              </div>
            </div>
          </GridDensityProvider>
        )}
      </div>
      {!narrow && decide}
    </div>
  )
}

function DecidePane({ paneId, sku, row, decided, onProblem, onBack, held, onPass, onDecide, onPhotos, onAddPhoto, photoHeld, note, onDismissNote, onReloadNote }: PaneProps & {
  paneId: string; sku: string; row: QcRow | null; decided: string[] | null; onProblem: () => void; onBack: () => void
}) {
  const narrow = useNarrow()
  const split = row ? [`${row.good} good`, row.held ? `${row.held} held` : null, row.failed ? `${row.failed} failed` : null].filter(Boolean).join(' · ') : null
  const books = row && row.held > 0 ? passBooksWords(row) : null
  return (
    <section id={paneId} tabIndex={-1} className={s.pane} aria-label={`Decide ${sku}`}>
      <header className={s.paneHead}>
        <h3 className={s.winHead}>{sku} · decide</h3>
        <span className={s.muted}>If somebody changed the count meanwhile, nothing happens and you see why</span>
      </header>
      {note && (
        <Banner tone={note.tone} title={note.title} onDismiss={onDismissNote}
          action={note.reload ? <Button size="sm" onClick={onReloadNote}>Load the new numbers</Button> : undefined}>
          {note.text}
        </Banner>
      )}
      {row && split && (
        <div>
          <StageBar variant="meter" size="sm" label={`${sku} quality split`} max={Math.max(1, row.received)}
            segments={[
              { id: 'good', label: 'good', value: row.good, tone: 'good' },
              { id: 'held', label: 'held', value: row.held, tone: 'warn' },
              { id: 'failed', label: 'failed', value: row.failed, tone: 'bad' },
            ]}
            words={<span className="nds-vh">{split}</span>} wordsText={split} />
          <p className={s.para}>{split}</p>
        </div>
      )}
      {row && row.held > 0 && <BucketPart row={row} bucket="HELD" held={held} touch={narrow} onPass={onPass} onDecide={onDecide} />}
      {row && row.failed > 0 && <BucketPart row={row} bucket="FAILED" held={held} touch={narrow} onPass={onPass} onDecide={onDecide} />}
      {(!row || row.held + row.failed === 0) && <p className={s.para}>Nothing waits on this line now.</p>}
      <div className={s.paneTools}>
        <Button size="sm" touch={narrow} onClick={onProblem}><TriangleAlert size={13} aria-hidden /> Add problem…</Button>
        <Button size="sm" touch={narrow} variant="link" onClick={onBack} title="Closes the window: the row is marked in the list">Open in Quality check</Button>
      </div>
      {row && books && (
        <p className={s.para}>
          {books} <Button size="sm" variant="link" onClick={() => onDecide({ kind: 'pass', bucket: 'HELD', row, editPlace: true })} heldReason={held}>Change lot or bin</Button>
        </p>
      )}
      <div>
        <p className={s.label}>Photos</p>
        <div className={s.photos}>
          {(row?.photos ?? []).map((url, i) => (
            <Thumbnail key={url} src={url} size="lg" hoverPreview={false} alt={`${sku} photo ${i + 1}`} title={`Look at photo ${i + 1} of ${row?.photos.length ?? 0}`}
              onClick={() => { if (row) onPhotos(row, i) }} />
          ))}
          {row && <Button size="sm" touch={narrow} onClick={() => onAddPhoto(row)} heldReason={photoHeld}><ImagePlus size={13} aria-hidden /> Add photo</Button>}
        </div>
        {row && row.photos.length === 0 && <p className={s.muted}>No photos yet.</p>}
      </div>
      <div>
        <p className={s.label}>QC note</p>
        <p className={s.para}>{row?.note ?? <span className={s.muted}>No note</span>}</p>
      </div>
      <div>
        <p className={s.label}>Decisions on this line</p>
        {decided == null ? <p className={s.muted}>Reading…</p>
          : decided.length === 0 ? <p className={s.para}>None yet.</p>
            : <ul className={s.decisions}>{decided.map((d) => <li key={d}>{d}</li>)}</ul>}
      </div>
    </section>
  )
}

/** One bucket of the line: "Held 2 · Not in stock yet: pass them in, or scrap them", − n +, Pass n, Scrap n…. */
function BucketPart({ row, bucket, held, touch, onPass, onDecide }: {
  row: QcRow; bucket: QcBucket; held: string | null; touch: boolean
  onPass: QcRowWindowProps['onPass']; onDecide: QcRowWindowProps['onDecide']
}) {
  const n = bucket === 'HELD' ? row.held : row.failed
  const claimed = claimedIn(row, bucket)
  // The count follows the line: a new count (a decision, a receipt) starts again at all of them.
  const key = `${row.id}:${bucket}:${n}`
  const [take, setTakeState] = useState<{ key: string; v: number }>({ key, v: n })
  const v = take.key === key ? take.v : n
  const setTake = (next: string | number) => setTakeState({ key, v: clampTake(next, n) })
  const word = bucket === 'HELD' ? 'held' : 'failed'
  const none = v === 0 ? 'Choose at least 1 unit.' : null
  const pass = () => (bucket === 'HELD' ? onPass(row, v) : onDecide({ kind: 'pass', bucket, row, take: v }))
  const scrap = () => onDecide({ kind: 'scrap', bucket, row, take: v })
  return (
    <div className={s.bucket}>
      <p className={s.para}>
        <Pill tone={bucket === 'HELD' ? 'warning' : 'danger'} dot size="sm">{bucket === 'HELD' ? 'Held' : 'Failed'} {n}</Pill>{' '}
        {bucket === 'HELD' ? 'Not in stock yet: pass them in, or scrap them' : 'Failed QC, never in stock: scrap them, or pass them after all'}
        {claimed > 0 && <>. <b>{claimed} of them {claimed === 1 ? 'stands' : 'stand'} in a claim to the supplier</b>: a scrap does not claim {claimed === 1 ? 'it' : 'them'} again</>}
      </p>
      <div className={s.bucketRow}>
        <span className={s.stepper}>
          <Button size="sm" touch={touch} aria-label={`${row.sku} ${word}: one less`} onClick={() => setTake(v - 1)} heldReason={v === 0 ? 'Already 0' : null}><Minus size={14} aria-hidden /></Button>
          <Input size="sm" inputMode="numeric" aria-label={`${word} units of ${row.sku} to decide`} fieldClassName={s.stepInput} value={String(v)} onChange={(e) => setTake(e.target.value)} />
          <Button size="sm" touch={touch} aria-label={`${row.sku} ${word}: one more`} onClick={() => setTake(v + 1)} heldReason={v >= n ? `All ${n} already` : null}><Plus size={14} aria-hidden /></Button>
        </span>
        {bucket === 'HELD' ? (
          <>
            <Button size="sm" touch={touch} variant="primary" onClick={pass} heldReason={held ?? none}><Check size={13} aria-hidden /> Pass {v}</Button>
            <Button size="sm" touch={touch} onClick={scrap} heldReason={held ?? none}><Trash2 size={13} aria-hidden /> Scrap {v}…</Button>
          </>
        ) : (
          <>
            <Button size="sm" touch={touch} onClick={pass} heldReason={held ?? none}><Check size={13} aria-hidden /> Pass {v}…</Button>
            <Button size="sm" touch={touch} variant="danger-outline" onClick={scrap} heldReason={held ?? none}><Trash2 size={13} aria-hidden /> Scrap {v}…</Button>
          </>
        )}
      </div>
    </div>
  )
}
