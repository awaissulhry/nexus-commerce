'use client'

/**
 * ISR v2 ST-2 — the Overview header's right side (boards S01, S01c, S14; Addendum 1): the stock sync chip (one state,
 * worst first; its popover closes on Esc and an outside click), the live note "Updated 10:42 · live" and Refresh.
 *
 * When the server stream is down the note turns amber and says the page checks every 30 s (S14 "Live updates lost");
 * after a failed refresh it says how old the numbers are (the banner under the header says the rest).
 */
import { ChevronDown, RefreshCw } from 'lucide-react'
import { DetailPopover } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { clockWords } from '../../_lib/whenWords'
import { stockHref } from '../_lib/stockRoutes'
import { syncSections, syncShort, type PushHealth, type SyncChip as Chip, type SyncStatus } from './syncChipModel'
import s from './overview.module.css'

const DOT = { danger: s.dotDanger, warning: s.dotWarn, info: s.dotInfo, neutral: s.dotNeutral } as const
const WORDS = { danger: s.syncDanger, warning: s.syncWarning, info: s.syncInfo, neutral: s.syncNeutral } as const

export function SyncChip({ chip, status, push, now, phone }: { chip: Chip; status: SyncStatus; push: PushHealth | null; now: number; phone?: boolean }) {
  const sections = syncSections(status, push, now, (iso) => clockWords(iso))
  const words = phone ? syncShort(chip) : chip.words
  return (
    <DetailPopover
      hoverDelay={0}
      label={chip.words}
      triggerLabel={`${chip.words}: open the sync details`}
      triggerClassName={phone ? `${s.syncTrigger} ${s.touch}` : s.syncTrigger}
      trigger={<span className={`${s.syncChip} ${WORDS[chip.tone]}`}><span className={`${s.dot} ${DOT[chip.tone]}`} aria-hidden />{words}<ChevronDown size={12} aria-hidden /></span>}
    >
      {({ close }) => (
        <div className={s.pop}>
          <div className={s.popTitle}>{chip.words}</div>
          {chip.risks.length > 0 && (
            <div className={s.popSection}>
              <span className={s.popHead}>Silent risks</span>
              {chip.risks.map((r) => <span key={r} className={s.popLineWarning}>{r}</span>)}
            </div>
          )}
          {sections.map((sec) => (
            <div key={sec.title} className={s.popSection}>
              <span className={s.popHead}>{sec.title}</span>
              <span className={sec.tone === 'danger' ? s.popLineDanger : sec.tone === 'warning' ? s.popLineWarning : undefined}>{sec.line}</span>
            </div>
          ))}
          <div className={s.popActions}>
            <Button size="sm" variant="primary" asChild><Link href={stockHref('syncControl', { tab: 'push' })} onClick={() => close()}>Open push status</Link></Button>
            <Button size="sm" asChild><Link href={stockHref('syncControl')} onClick={() => close()}>Open Sync control</Link></Button>
          </div>
        </div>
      )}
    </DetailPopover>
  )
}

export interface LiveNoteProps {
  updatedAt: number | null
  live: boolean
  failed: boolean
  reading: boolean
  onRefresh: () => void
  phone?: boolean
}

/** "Updated 10:42 · live" + Refresh (icon). Amber when the stream is down or the last read failed. */
export function LiveNote({ updatedAt, live, failed, reading, onRefresh, phone }: LiveNoteProps) {
  const at = updatedAt ? clockWords(updatedAt) : null
  const words = !at ? 'Reading…' : failed ? `Updated ${at} · not refreshed` : live ? `Updated ${at} · live` : `Updated ${at} · checking every 30 s`
  const warn = failed || (!!at && !live)
  return (
    <span className={s.headerEnd}>
      <span className={s.live} role="status" aria-live="polite">
        <span className={`${s.dot} ${warn ? s.dotWarn : ''}`} aria-hidden />
        {words}
      </span>
      {!phone && <RefreshButton reading={reading} onRefresh={onRefresh} />}
    </span>
  )
}

export function RefreshButton({ reading, onRefresh, phone }: { reading: boolean; onRefresh: () => void; phone?: boolean }) {
  return (
    <Button size="sm" touch={phone} aria-label="Refresh" title="Refresh (r)" onClick={onRefresh} heldReason={reading ? 'Reading…' : null}>
      <RefreshCw size={14} aria-hidden />
    </Button>
  )
}
