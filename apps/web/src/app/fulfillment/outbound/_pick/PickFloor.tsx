'use client'

/**
 * Outbound › Pick lists on a phone (boards O11PickListsPhone, O13BatchPhone): a walk as floor rows, one bin at a time —
 * To pick, or one batch's pile.
 *
 *   Header   "To pick · IT-MAIN" · a batch: "Pick to pile · Marco R."
 *   Main     the page's notices · progress (ring "2/8 · 2 of 8 bins ticked", "3 of 12 units in the basket") · the walk strip · scan a SKU or bin label to tick its row (a scanner, or typed) ·
 *            what the last scan did · the next bin big, with one Picked button · every bin as a floor row (tap ticks or
 *            unticks it)
 *   Actions  the page's: Pack · "Mark all N picked" (To pick) · Cancel · "Mark batch picked" (a batch); the last is the main one
 *
 * Ticks are a walking aid on the phone; only the actions write. No key hints on a phone.
 */
import { Fragment, type ReactNode } from 'react'
import { CheckCircle2, Check } from 'lucide-react'
import { Banner, Card, Thumbnail } from '@/design-system/components'
import { FloorActionBar, FloorButton, type FloorActions, FloorFrame, FloorHeader, FloorList, FloorListRow, ScanInput } from '@/design-system/floor'
import { Tag } from '@/design-system/primitives'
import { itemWords, lineForWords, nextLine, phoneRowWords, stockWords, type PickLine } from './pickModel'
import { ProgressLine, WalkStrip } from './WalkParts'
import { floorProgressView, shipByPassedWords, walkView } from './walkModel'
import s from './pick.module.css'

export interface PickFloorProps {
  title: string
  lines: readonly PickLine[]
  ticked: ReadonlySet<string>
  /** What the last scan did. */
  note: { tone: 'success' | 'danger'; words: string } | null
  onScan: (code: string) => void
  onToggle: (key: string) => void
  /** The bar at the bottom; the last action is the main one. */
  actions: FloorActions
  /** Banners above the progress (a refresh error, the answer to a write). */
  notices?: ReactNode
  /** The clock (tests pin it). */
  now?: number
}

export function PickFloor({ title, lines, ticked, note, onScan, onToggle, actions, notices, now = Date.now() }: PickFloorProps) {
  const next = nextLine(lines, ticked)
  const walk = walkView(lines, ticked)
  const nextStock = next ? stockWords(next) : null
  return (
    <div className={s.floor}>
      <FloorFrame
        fill={false}
        label="Pick"
        header={<FloorHeader title={title} />}
        actions={(
          <FloorActionBar label="Pick" actions={actions} />
        )}
      >
        <div className={s.floorMain}>
          {notices}
          {/* Visual pass (board O11PickListsPhone): ring "1/5 · 1 of 5 bins ticked", the basket, then the walk (a bin pill
              ticks its row). */}
          <ProgressLine view={floorProgressView(lines, ticked)} label="Bins ticked">
            {walk && <WalkStrip walk={walk} onGo={(key) => { if (!ticked.has(key)) onToggle(key) }} />}
          </ProgressLine>
          <ScanInput
            label="Scan a SKU or bin to tick it"
            hint="Or tap a row"
            scannedLabel={(code) => `Read ${code}`}
            keepFocus={false}
            onScan={(code) => onScan(code)}
          />
          {note && <Banner tone={note.tone}>{note.words}</Banner>}
          {next ? (
            <Card padded>
              <div className={s.nextBody}>
                <span className={s.muted}>Next bin</span>
                <div className={s.nextHead}>
                  <span className={`${s.big} ${s.mono}`}>{next.bin ?? 'No bin'}</span>
                  <span className={s.grow} />
                  <span className={s.big}>× {next.quantity}</span>
                </div>
                <div className="nds-cell-identity">
                  <Thumbnail src={next.thumbnailUrl} alt={itemWords(next) || next.sku} size="lg" hoverPreview={false} />
                  <div className="nds-cell-identity-meta">
                    <div className="nds-cell-title-row"><span className="nds-cell-sku">{next.sku}</span></div>
                    <p className={s.nextFor}>{itemWords(next) && `${itemWords(next)} · `}for {lineForWords(next).split(', ').map((order, i, all) => <Fragment key={order}><span className={s.whole}>{order}{i < all.length - 1 && ','}</span> </Fragment>)}</p>
                  </div>
                </div>
                {nextStock && nextStock.tone !== 'neutral' && <div><Tag tone={nextStock.tone}>{nextStock.detail}</Tag></div>}
                <FloorButton variant="success" size="lg" block icon={<Check aria-hidden />} onClick={() => onToggle(next.key)}>Picked</FloorButton>
              </div>
            </Card>
          ) : lines.length > 0 ? (
            <Banner tone="success" icon={<CheckCircle2 size={18} aria-hidden />} title="Every bin is ticked">Mark them picked to send them to Pack.</Banner>
          ) : null}
          <FloorList label="Bins">
            {lines.map((line) => {
              const on = ticked.has(line.key)
              const words = phoneRowWords(line, on)
              const late = on ? null : shipByPassedWords(line.shipBy, now)
              return (
                <FloorListRow
                  key={line.key}
                  icon={<Thumbnail src={line.thumbnailUrl} alt={itemWords(line) || line.sku} size="lg" hoverPreview={false} />}
                  title={<span className={s.mono}>{line.bin ?? 'No bin'}</span>}
                  meta={(
                    <span className={s.rowMeta}>
                      <span className={s.mono}>{line.sku}</span><span>{itemWords(line)}</span>
                      {late && <span className={s.lateTags}>{late.split(' · ').map((w) => <Tag key={w} tone="danger">{w}</Tag>)}</span>}
                    </span>
                  )}
                  tone={words.tone}
                  count={line.quantity}
                  countLabel={words.status}
                  selected={on}
                  onPress={() => onToggle(line.key)}
                />
              )
            })}
          </FloorList>
        </div>
      </FloorFrame>
    </div>
  )
}
