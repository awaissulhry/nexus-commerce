'use client'

/**
 * ISR v2 IN-7 — the Receive desk's parts: the scan box, a shipment tile (I20), a line tile (I21), This session (I21),
 * the over-receipt question (I22) and the done summary (I43). Words come from `receiveModel.ts`.
 */
import { forwardRef, useState, type FormEvent, type ReactNode } from 'react'
import { Box, Check, ScanLine, Truck, Undo2, Volume2, VolumeX } from 'lucide-react'
import { StageBar } from '@/design-system/charts/stage-bar'
import { Banner, Modal, SummaryTable, Thumbnail } from '@/design-system/components'
import { BucketSplit } from '@/design-system/floor/BucketSplit'
import { GridDensityProvider } from '@/design-system/lib/density'
import { Button, Input, RadioCard, Tag, Toggle } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { clockWords } from '../../_lib/whenWords'
import {
  inQc, lineTags, lineTitle, lineTone, overChoices, splitForCount,
  type DeskRow, type DoneSummary, type LineTagTone, type OverChoice, type OverReceipt, type ReceiveLine, type SessionRow, type Split,
} from './receiveModel'
import { UrgentTag } from '../_lib/UrgentTag'
import s from './receive.module.css'

const TAG_TONE: Record<LineTagTone, 'success' | 'warning' | 'danger' | 'info'> = { good: 'success', warn: 'warning', bad: 'danger', info: 'info' }

export function LineTagList({ tags }: { tags: Array<{ tone: LineTagTone; words: string }> }) {
  if (tags.length === 0) return null
  return <span className={s.tileTags}>{tags.map((t) => <Tag key={t.words} tone={TAG_TONE[t.tone]}>{t.words}</Tag>)}</span>
}

// ── The scan box ──

export interface ScanBoxProps {
  label: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  onScan: (code: string) => void
  flash: 'good' | 'bad' | null
  note: ReactNode
  noteTone?: 'bad' | null
  busy?: boolean
  /** A control beside the field (the phone's camera button, board I26). */
  action?: ReactNode
}

/** The floor's scan field (a Bluetooth / USB scanner types and presses Enter). Enter on an empty box = Save (I21). */
export const ScanBox = forwardRef<HTMLInputElement, ScanBoxProps>(function ScanBox({ label, placeholder, value, onChange, onScan, flash, note, noteTone, busy, action }, ref) {
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onScan(value)
  }
  return (
    <form className={s.scanForm} onSubmit={submit} aria-busy={busy || undefined}>
      <label className={s.scanLabel} htmlFor="receive-scan">{label}</label>
      <div className={s.scanBox} data-flash={flash ?? undefined}>
        <Input
          id="receive-scan"
          ref={ref}
          autoFocus
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          enterKeyHint="enter"
          placeholder={placeholder}
          leadingIcon={<ScanLine size={18} aria-hidden />}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-describedby="receive-scan-note"
        />
        {action}
      </div>
      <p id="receive-scan-note" className={s.scanNote} data-tone={noteTone ?? undefined} role="status" aria-live="polite">{note}</p>
    </form>
  )
})

/** What became of the last press, said beside the buttons it was pressed on: a person who scrolled down to them sees it, and no button moves. */
export interface Refusal { title: string; words: string; retry: boolean }
export function RefusalNote({ refusal, onRetry, busy, onDismiss }: { refusal: Refusal; onRetry?: () => void; busy: boolean; onDismiss: () => void }) {
  return (
    <span className={s.refusal} data-tone={refusal.retry ? 'warn' : undefined}>
      <span role="alert"><b>{refusal.title}.</b> {refusal.words}</span>
      {refusal.retry && onRetry
        ? <Button size="sm" onClick={onRetry} heldReason={busy ? 'Saving…' : null}>Try again</Button>
        : !refusal.retry && <Button size="sm" variant="quiet" onClick={onDismiss}>OK</Button>}
    </span>
  )
}

export function SoundSwitch({ on, onChange, phone = false }: { on: boolean; onChange: (next: boolean) => void; phone?: boolean }) {
  // A phone header has room for 44 px icons only (as Arrivals, board I40): the switch becomes one pressed/not icon.
  if (phone) {
    return (
      <Button size="sm" variant="quiet" className={`icon ${s.phoneIcon}`} touch aria-pressed={on} aria-label="Scan sound" title={on ? 'Scan sound on' : 'Scan sound off'} onClick={() => onChange(!on)}>
        {on ? <Volume2 size={18} aria-hidden /> : <VolumeX size={18} aria-hidden />}
      </Button>
    )
  }
  return (
    <span className={s.sound}>
      <Toggle size="sm" checked={on} onChange={onChange} aria-label="Scan sound" />
      <span aria-hidden>Sound</span>
    </span>
  )
}

// ── A shipment on the desk (I20) ──

export function ShipmentTile({ row, href, picked, onOpen }: { row: DeskRow; href: string; picked?: boolean; onOpen?: () => void }) {
  return (
    <Link
      href={href}
      className={s.tile}
      data-tone={row.tone}
      data-picked={picked ? 'true' : undefined}
      onClick={onOpen ? (e) => { e.preventDefault(); onOpen() } : undefined}
    >
      <span className={s.tileIcon} aria-hidden>{row.here ? <Box size={18} /> : <Truck size={18} />}</span>
      <span className={s.tileMain}>
        <span className={s.tileTitle} title={row.name}>{row.name}</span>
        {row.supplier && <span className={s.tileFrom} title={row.supplier}>{row.supplier}</span>}
        {row.urgent && row.urgent.out + row.urgent.critical > 0 && <span className={s.tileTags}><UrgentTag urgent={row.urgent} /></span>}
        <span className={s.tileSub}>{row.sub}</span>
      </span>
      <span className={s.tileUnits}>
        <span className={s.big}>{row.received}</span>
        <span className={s.muted}>of {row.expected} units{row.over > 0 ? ` · ${row.over} too many` : ''}</span>
      </span>
      <span className={s.tileBar}>
        <StageBar
          variant="meter"
          size="sm"
          label={`${row.name} received`}
          max={Math.max(row.expected, 1)}
          segments={[{ id: 'in', label: 'received', value: row.received, tone: 'good' }]}
          words={<span className="nds-vh">{row.received} of {row.expected} received</span>}
          wordsText={`${row.received} of ${row.expected} received`}
        />
      </span>
    </Link>
  )
}

// ── A line of the open shipment (I21) ──

export function LineTile({ line, open, moved, href, onOpen }: { line: ReceiveLine; open: boolean; moved: number; href: string; onOpen?: () => void }) {
  const tags = lineTags(line)
  if (moved) tags.push({ tone: 'warn', words: `Moved ${moved > 0 ? '+' : ''}${moved}` })
  const max = Math.max(line.quantityExpected, line.quantityReceived, 1)
  const passed = Math.max(0, line.quantityReceived - inQc(line) - (line.quantityScrapped ?? 0))
  return (
    <Link href={href} replace scroll={false} className={s.tile} data-tone={lineTone(line)} aria-current={open ? 'true' : undefined} onClick={onOpen}>
      <span className={s.tileThumb}><Thumbnail src={line.product?.thumbnailUrl ?? null} alt={lineTitle(line)} size="lg" hoverPreview={false} /></span>
      <span className={s.tileMain}>
        <span className={s.tileTitle} title={lineTitle(line)}>{lineTitle(line)}</span>
        <span className={s.tileSku}>{line.sku}</span>
        <LineTagList tags={tags} />
      </span>
      <span className={s.tileUnits}>
        <span className={s.big}>{line.quantityReceived}</span>
        <span className={s.muted}>of {line.quantityExpected}</span>
      </span>
      <span className={s.tileBar}>
        <StageBar
          variant="meter"
          size="sm"
          label={`${line.sku} received`}
          max={max}
          segments={[
            { id: 'good', label: 'good', value: passed, tone: open ? 'cat-1' : 'good' },
            { id: 'hold', label: 'on hold', value: line.quantityHeld ?? 0, tone: 'warn' },
            { id: 'fail', label: 'failed', value: line.quantityFailed ?? 0, tone: 'bad' },
          ]}
          words={<span className="nds-vh">{line.quantityReceived} of {line.quantityExpected} received</span>}
          wordsText={`${line.quantityReceived} of ${line.quantityExpected} received`}
        />
      </span>
    </Link>
  )
}

// ── This session (I21) ──

const UNDO_LATER = 'Undo opens on the shipment it was received on.'

/** The open line's split (I21): Hold, Failed and Scrap take their units out of Good, so the parts always add up to the count. */
export function QualitySplit({ count, split, onChange, heldReason }: { count: number; split: Split; onChange: (next: Split) => void; heldReason: string | null }) {
  return (
    <BucketSplit
      label="Quality check · adds up to Count now"
      description="Good is the rest: what you do not hold, fail or scrap"
      total={count}
      value={split}
      rest="pass"
      bigStep={null}
      onChange={(next) => onChange(splitForCount(next, count))}
      heldReason={heldReason}
    />
  )
}

export function SessionLog({ rows, onUndo, undoHeld }: { rows: SessionRow[]; onUndo?: (row: SessionRow) => void; undoHeld?: string | null }) {
  // Undo is offered on the newest save only (I46), and not on a refusal or a correction.
  const undoable = (r: SessionRow, i: number) => i === 0 && !r.refused && !r.carton && r.units > 0
  return (
    <SummaryTable
      label="This session"
      density="roomy"
      stackOnPhone
      columns={['Time', 'Receipt · result · lot and bin', 'Units', 'Undo']}
      align={['left', 'left', 'right', 'right']}
      widths={['64px', undefined, '64px', '96px']}
      rows={rows.map((r, i) => ({
        id: r.id,
        cells: [
          clockWords(r.at),
          <span key="what" className={s.logWhat}>
            {r.carton ? <span className={s.tileSku}>{r.sku}</span> : (
              <span className="nds-cell-identity">
                <GridDensityProvider value="compact"><Thumbnail src={r.photo ?? null} alt="" hoverPreview={false} /></GridDensityProvider>
                <span className="nds-cell-identity-meta">
                  <span className="nds-cell-title-row">{r.title}</span>
                  <span className="nds-cell-sub"><span className="nds-cell-sku">{r.sku}</span></span>
                </span>
              </span>
            )}
            <span className={s.logTags}>
              <LineTagList tags={r.results} />
              {r.refused ? <span>{r.refused}</span> : r.detail ? <span>{r.detail}</span> : r.stock ? <span>Stock +{r.stock}</span> : null}
            </span>
            {!r.refused && (r.who || r.lot || r.bin) && (
              <span className={s.muted}>{[r.who, r.lot ? `lot ${r.lot}` : '', r.bin ? `bin ${r.bin}` : ''].filter(Boolean).join(' · ')}</span>
            )}
          </span>,
          r.units > 0 ? `+${r.units}` : String(r.units),
          undoable(r, i)
            ? <Button key="undo" size="sm" variant="quiet" onClick={onUndo ? () => onUndo(r) : undefined} heldReason={onUndo ? undoHeld ?? null : UNDO_LATER} aria-keyshortcuts="U"><Undo2 size={14} aria-hidden /> Undo</Button>
            : null,
        ],
      }))}
    />
  )
}

// ── Over-receipt (I22) ──

export function OverReceiptModal({ sku, over, busy, onChoose, onClose }: {
  sku: string
  over: OverReceipt | null
  busy: boolean
  onChoose: (choice: OverChoice) => void
  onClose: () => void
}) {
  const [choice, setChoice] = useState<OverChoice>('report')
  if (!over) return null
  const choices = overChoices(over)
  const picked = choices.find((c) => c.id === choice) ?? choices[0]
  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={`${over.over} more than expected`}
      subtitle={`${sku}: ${over.before} of ${over.expected} were in, you counted ${over.counted}. Nothing is booked until you choose.`}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>Back to the count</Button>
          <span className="grow" />
          <Button variant="primary" onClick={() => onChoose(choice)} heldReason={busy ? 'Saving…' : null}><Check size={14} aria-hidden /> {picked.button}</Button>
        </>
      )}
    >
      <div className={s.dialog}>
        <div className={s.facts}>
          <Fact label="Expected" value={over.expected} />
          <Fact label="In before" value={over.before} />
          <Fact label="Counted now" value={over.counted} />
          <Fact label="Over" value={over.over} sub="more than expected" />
        </div>
        <div role="radiogroup" aria-label="What to book" className={s.dialog}>
          {choices.map((c) => (
            <RadioCard
              key={c.id}
              name="over-choice"
              value={c.id}
              checked={choice === c.id}
              selected={choice === c.id}
              onChange={() => setChoice(c.id)}
              title={c.title}
              description={c.description}
            />
          ))}
        </div>
      </div>
    </Modal>
  )
}

function Fact({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div className={s.fact}>
      <span className={s.factLabel}>{label}</span>
      <span className={s.big}>{value}</span>
      {sub && <span className={s.muted}>{sub}</span>}
    </div>
  )
}

// ── Done (I43) ──

export function DoneSummaryModal({ summary, unsaved = null, onClose, qcHref, onKeepOpen, onCloseShort }: {
  summary: DoneSummary | null
  /** Pieces counted on the open line or in the carton that nobody saved: the numbers below do not hold them. */
  unsaved?: string | null
  onClose: () => void
  qcHref: string
  onKeepOpen: () => void
  onCloseShort?: () => void
}) {
  if (!summary) return null
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={`${summary.name}: what came in`}
      subtitle="Before you leave: lines still short do not get forgotten."
      footer={(
        <>
          <Button variant="quiet" onClick={onClose}>Back to receiving</Button>
          <span className="grow" />
          {summary.toGo > 0 && onCloseShort && <Button onClick={onCloseShort}>Close short… · {summary.toGo} {summary.toGo === 1 ? 'unit' : 'units'}</Button>}
          {summary.qc > 0 && <Button asChild><Link href={qcHref}>Open Quality check</Link></Button>}
          <Button variant="primary" onClick={onKeepOpen}><Check size={14} aria-hidden /> {summary.toGo > 0 ? 'More coming · keep it open' : 'Back to the desk'}</Button>
        </>
      )}
    >
      <div className={s.dialog}>
        {unsaved && <Banner tone="warning" title={unsaved}>They are not in the numbers below. Go back to receiving and press Save.</Banner>}
        <div className={s.facts}>
          <Fact label="Received" value={`${summary.received} of ${summary.expected}`} sub={summary.receivedWords} />
          <Fact label="Into stock" value={summary.intoStock} sub={summary.stockWords} />
          <Fact label="In Quality check" value={summary.qc} sub={summary.qcWords} />
          <Fact label="Still to come" value={summary.toGo} sub={summary.toGoWords} />
        </div>
        <SummaryTable
          label={`${summary.name}: lines`}
          stackOnPhone
          columns={['Line', 'Received', 'Expected', 'In', 'Left']}
          align={['left', 'left', 'right', 'right', 'right']}
          widths={['38%', undefined, '80px', '56px', '96px']}
          rows={summary.lines.map(({ line, title, expected, received, left }) => ({
            id: line.id,
            cells: [
              <span key="line" className={s.doneLine}>
                <Thumbnail src={line.product?.thumbnailUrl ?? null} alt={title} hoverPreview={false} />
                <span className={s.tileMain}><span>{title}</span><span className={s.tileSku}>{line.sku}</span></span>
              </span>,
              <StageBar
                key="bar"
                variant="meter"
                size="sm"
                label={`${line.sku} received`}
                max={Math.max(expected, received, 1)}
                segments={[
                  { id: 'good', label: 'good', value: Math.max(0, received - inQc(line) - (line.quantityScrapped ?? 0)), tone: 'good' },
                  { id: 'hold', label: 'on hold', value: line.quantityHeld ?? 0, tone: 'warn' },
                  { id: 'fail', label: 'failed', value: line.quantityFailed ?? 0, tone: 'bad' },
                ]}
                words={<span className="nds-vh">{received} of {expected}</span>}
                wordsText={`${received} of ${expected}`}
              />,
              String(expected),
              String(received),
              <LineTagList key="left" tags={[left]} />,
            ],
          }))}
        />
        {summary.closeShortWait && <p className={s.warnLine}>{summary.closeShortWait}</p>}
        <p className={s.info}>Cost: every receipt uses its line cost from the PO. A receipt whose cost had to be estimated says so in the shipment&apos;s Costs.</p>
      </div>
    </Modal>
  )
}
