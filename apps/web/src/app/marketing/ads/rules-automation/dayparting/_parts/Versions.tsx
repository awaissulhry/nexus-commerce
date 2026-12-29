'use client'

/** Every saved version of a plan, newest first, with the way back to an older week. Going back is a new version: nothing is lost. */
import { useState } from 'react'
import { Banner, SummaryTable } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { emitAdsChange } from '../../_shared/adsBus'
import { NotRead } from '../../../_parts/states'
import { call, useRead } from '../_data/api'
import { whenSaid } from '../_model/clock'
import { levelIn, type Level } from '../_model/levels'
import { whatChanged, type Version } from '../_model/versions'
import { weekOf } from '../_model/week'
import { WeekMini } from './bits'
import { weekSaid } from './TemplatesWindow'
import { NotDone } from '../../../_parts/NotDone'

export function Versions({ planId, levels, timezone, held, onBack }: { planId: string; levels: readonly Level[]; timezone: string; /** Why going back is not possible now. */ held?: string | null; onBack: (words: string) => void }) {
  const read = useRead<{ items: Version[] }>(`rank-schedule-groups/${planId}/versions?limit=30`), items = read.data?.items
  const [ask, setAsk] = useState<Version | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const back = async (v: Version) => {
    setBusy(true); setError('')
    const res = await call<{ armed?: boolean }>('POST', `rank-schedule-groups/${planId}/restore-version`, { versionId: v.id })
    setBusy(false)
    if (!res.ok) { setError(res.error); return }
    setAsk(null); emitAdsChange('ads.schedule.changed'); void read.again()
    onBack(`The week of ${whenSaid(v.createdAt, timezone)} is back.${res.body?.armed ? ' It works within 15 minutes.' : ''}`)
  }
  if (!items) return read.error ? <NotRead what="The versions" onRetry={() => void read.again()}>The plan itself is safe.</NotRead> : <div className="ads-col" role="status" aria-label="Reading the versions"><Skeleton height={34} /><Skeleton height={34} /></div>
  return (
    <div className="ads-col ads-gap">
      {error && <NotDone title="Not changed" words={error} />}
      {ask && (
        <Banner tone="info" title={`Go back to the week of ${whenSaid(ask.createdAt, timezone)}?`} action={<span className="ads-row tight"><Button size="sm" onClick={() => setAsk(null)}>No</Button><Button size="sm" variant="primary" heldReason={busy ? 'One moment…' : null} onClick={() => void back(ask)}>Yes, go back</Button></span>}>
          The hours and the level of all other hours change. The campaigns stay, and the plan stays on or off as it is now. The newer versions stay in this list.
        </Banner>
      )}
      {!items.length ? <p className="ads-sub">No version yet. The first one is kept with your next save.</p> : (
        <SummaryTable label="Versions" density="roomy" stackOnPhone columns={['The week', 'When', 'Who', 'What changed', '']} widths={['20%', '15%', '18%', '29%', '18%']}
          rows={items.map((v, i) => { const week = weekOf(v.windows), rest = v.defaultTargetKey ?? ''; return { id: v.id, cells: [
            <WeekMini key="w" week={week} rest={rest} levels={levels} label={weekSaid(week, rest, levels)} />, whenSaid(v.createdAt, timezone), v.who ?? 'Nexus', whatChanged(v, items[i + 1], (k) => levelIn(levels, k).name),
            i === 0 ? <Tag key="t" tone="info">Now</Tag> : <Button key="b" size="sm" heldReason={held ?? null} onClick={() => setAsk(v)}>Go back to this…</Button>] } })} />
      )}
    </div>
  )
}
