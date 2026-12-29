'use client'

/**
 * ISR v2 ST-13 — the top of the Overview tab (board S13):
 *
 *   HeldBanners     one amber banner per held channel policy: "Stock sync held: Etsy (all markets)", what it means, how
 *                   many rows it holds, who held it; Release… (the policy release with its confirm words) · Open policies
 *   ChannelTable    one row per channel: accounts, Push health / Policies, publish mode · stock sync (Hold… / Release),
 *                   rows by mode, the last stock number that arrived · failures 24 h (→ Push health), markets · new listings, note
 *   NumbersFold     the 8 old tiles, folded into one line ("Numbers  Listed SKUs 64 · Rows 212 · …")
 */
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Info, Pause, Play } from 'lucide-react'
import { Banner, MetricStrip, type Metric } from '@/design-system/components'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { Button, Pill, Tag } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { whenInSentence } from '../../_lib/whenWords'
import { TipText } from '../sync-control/SyncTip'
import { CONTROL_HELP } from '../sync-control/sync-control-shared'
import { ModeBar } from './syncColumns'
import { lastPushWords, publishSaid, sendingWords, type ChannelCard, type HeldBanner, type NumberTile, type PushStatus } from './syncModel'
import s from './sync.module.css'

export const HOW_CHOSEN =
  'How each listing’s number is chosen, first rule wins: FBA is never pushed; a held channel policy holds it; a held listing holds it; a pin sends the pinned number; Follow sends what is available in the warehouses that feed that channel and market, minus the buffer, never below 0. No warehouse feeds it: Uncounted, nothing is sent (never a made-up 0).'

export interface HeldBannersProps {
  banners: readonly HeldBanner[]
  policiesHref: string
  onRelease: (b: HeldBanner) => void
  heldReason: string | null
  phone?: boolean
}

export function HeldBanners({ banners, policiesHref, onRelease, heldReason, phone }: HeldBannersProps) {
  return (
    <>
      {banners.map((b) => (
        <Banner key={b.key} tone="warning" title={`Stock sync held: ${b.scope}`}
          action={(
            <span className={s.headerEnd}>
              <TipText help={CONTROL_HELP.policyResume}>
                <Button size="sm" touch={phone} heldReason={heldReason} onClick={() => onRelease(b)}><Play size={13} aria-hidden /> Release…</Button>
              </TipText>
              <Link href={policiesHref} className="nds-cell-title-link">Open policies</Link>
            </span>
          )}>
          Quantities are NOT being sent to {b.scope.replace(/ \(all markets\)$/, '')} while the hold is on. It never stops selling: listings keep the last number.
          {` ${b.rows} ${b.rows === 1 ? 'row' : 'rows'}`}
          {b.heldBy ? ` · held by ${b.heldBy.actor} ${whenInSentence(b.heldBy.at)}.` : '.'}
        </Banner>
      ))}
    </>
  )
}

export interface ChannelTableProps {
  cards: readonly ChannelCard[]
  pushes: readonly PushStatus[] | undefined
  pushHref: string
  policiesHref: string
  onHold: (card: ChannelCard) => void
  onRelease: (card: ChannelCard) => void
  heldReason: string | null
  reading: boolean
}

const CARD_KEY = (c: ChannelCard) => c.channel

export function ChannelTable({ cards, pushes, pushHref, policiesHref, onHold, onRelease, heldReason, reading }: ChannelTableProps) {
  // Together 1,144 px: whole on a 1280 screen (its box is 1,146). On a wider one every column grows by its share.
  const columns = useMemo<Array<Column<ChannelCard>>>(() => [
    {
      key: 'channel', label: 'Channel', width: 104,
      render: (c) => (
        <span className={s.chanName}>
          <b>{c.label}</b>
          <span className={s.sub}>{c.accounts} {c.accounts === 1 ? 'account' : 'accounts'}</span>
        </span>
      ),
    },
    {
      key: 'state', label: 'Publish · stock sync', width: 158,
      render: (c) => {
        const push = pushes?.find((p) => p.channel === c.channel)
        const publish = publishSaid(push)
        return (
          <span className={s.chanState}>
            <TipText help={publish.help}><Tag tone={publish.tone}>{publish.words}</Tag></TipText>
            {c.held
              ? <Pill tone="warning" dot>Stock sync held</Pill>
              : <Pill tone={c.partlyHeld || (push && push.mode !== 'live') ? 'warning' : 'info'} dot>{sendingWords(push, c.partlyHeld)}</Pill>}
          </span>
        )
      },
    },
    { key: 'modes', label: 'Rows by mode', width: 168, render: (c) => <ModeBar byMode={c.byMode} /> },
    { key: 'push', label: 'Last push · failures 24 h', width: 156, render: (c) => {
      const w = lastPushWords(pushes?.find((p) => p.channel === c.channel))
      return (
        <span className={s.twoLine}>
          <span className={s.small}>{w.last}</span>
          {w.bad ? <Link href={pushHref} className={`nds-cell-title-link ${s.dangerText}`}>{w.failed}</Link> : <span className={s.sub}>{w.failed}</span>}
        </span>
      )
    } },
    {
      key: 'markets', label: 'Markets · new listings', width: 166,
      render: (c) => (
        <span className={s.twoLine}>
          <span className={s.markets}>
            {c.markets.map((m) => <Tag key={m.code} tone={m.held ? 'warning' : 'neutral'}><span className={s.lockLine}>{m.held ? <Pause size={10} aria-label="held" /> : null}{m.code}</span></Tag>)}
          </span>
          <span className={s.sub}>New listings: {c.newListings}</span>
        </span>
      ),
    },
    { key: 'note', label: 'Note', width: 150, render: (c) => <span className={s.note}>{c.held ? 'Held: quantities are not sent here; listings keep selling at the last number.' : c.note ?? ''}</span> },
    {
      key: 'actions', label: '', align: 'right', width: 242, stickyRight: true,
      render: (c) => (
        <span className={s.rowActions}>
          <Link href={pushHref} className="nds-cell-title-link">Push health</Link>
          <Link href={policiesHref} className="nds-cell-title-link">Policies</Link>
          {c.held
            ? <Button size="xs" heldReason={heldReason} aria-label={`Release the stock sync of ${c.label}`} onClick={() => onRelease(c)}><Play size={12} aria-hidden /> Release</Button>
            : <TipText help={CONTROL_HELP.policyPause}><Button size="xs" variant="ghost" heldReason={heldReason} aria-label={`Hold the stock sync of ${c.label}`} onClick={() => onHold(c)}><Pause size={12} aria-hidden /> Hold…</Button></TipText>}
        </span>
      ),
    },
  ], [pushes, pushHref, policiesHref, onHold, onRelease, heldReason])
  return (
    <div className={s.channels}>
      <DataGrid<ChannelCard> size="sm" headerMenus={false} columns={columns} rows={[...cards]} rowKey={CARD_KEY}
        rowClassName={(c) => (c.held ? s.heldRow : undefined)}
        emptyState={<span className={s.muted}>{reading ? 'Reading…' : 'No channel has a listing yet.'}</span>} />
    </div>
  )
}

export function NumbersFold({ tiles, routesHref }: { tiles: readonly NumberTile[]; routesHref: string }) {
  const [open, setOpen] = useState(false)
  const metrics: Metric[] = tiles.map((t) => ({ label: t.label, value: t.value?.toLocaleString('en-GB') ?? '…', title: t.help }))
  return (
    <section className={s.numbers} aria-label="Numbers">
      <div className={s.numbersHead}>
        <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />} Numbers
        </Button>
        {!open && (
          <span className={s.numbersLine}>
            {tiles.map((t, i) => (
              <span key={t.key}>{i > 0 ? ' · ' : ''}<TipText help={t.help}><span>{t.label} <b>{t.value?.toLocaleString('en-GB') ?? '…'}</b></span></TipText></span>
            ))}
          </span>
        )}
        <TipText help={HOW_CHOSEN}><span className={`${s.muted} ${s.lockLine}`}><Info size={13} aria-hidden /> How the number is chosen</span></TipText>
        <Link href={routesHref} className="nds-cell-title-link">Routes & policies</Link>
      </div>
      {open && <MetricStrip metrics={metrics} />}
    </section>
  )
}
