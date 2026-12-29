'use client'

import { num } from '@/design-system/lib/format'
import { when } from '@/design-system/grid/renderers/format'
import { useEffect, useState } from 'react'
import Link from '@/lib/workspaces/Link'
import { Banner, Drawer } from '@/design-system/components'
import type { ColDef } from '@/design-system/grid'
import { GridCardList, useCardList } from '@/design-system/grid/card-list'
import { DataGrid } from '@/design-system/grid/datagrid'
import { Button } from '@/design-system/primitives'
import { ImpactReview } from './ImpactReview'
import { channelLabel } from '../files/model'
import * as api from './api'
import styles from './impactReview.module.css'

const STATE_WORD: Record<string, string> = { MAPPING_SCANNING: 'Still counting', MAPPING_REVIEW: 'Ready to look at', MAPPING_APPLIED: 'Switched on', MAPPING_STALE: 'Out of date', MAPPING_FAILED: 'Did not work' }

type Kept = Awaited<ReturnType<typeof api.fetchMappingHistory>>
type Review = Kept['reviews'][number]
type Revision = Kept['revisions'][number]
const stateWord = (r: Review) => STATE_WORD[r.status] ?? r.status
const countWord = (r: Review) => `${num(r.processed)} of ${num(r.total)}`
const reasonWord = (r: Revision) => r.reason ?? 'A rule was changed'
const checkHref = (r: Review) => `/channels/mapping/impact/${r.id}`
const REVIEW_CARD: ColDef<Review>[] = [{ field: 'createdAt', headerName: 'Started' }, { field: 'status', headerName: 'State' }, { field: 'processed', headerName: 'Products looked at' }, { colId: 'open', headerName: 'Check' }]
const VERSION_CARD: ColDef<Revision>[] = [{ field: 'version', headerName: 'Version' }, { field: 'createdAt', headerName: 'Saved' }, { field: 'reason', headerName: 'Reason' }, { colId: 'restore', headerName: 'Bring back' }]

export function HistoryDrawer({ channel, market, token, onClose, onApplied }: {
  channel: string; market: string; token: string; onClose: () => void; onApplied: () => void
}) {
  const [history, setHistory] = useState<Kept | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [job, setJob] = useState<string | null>(null)
  const phone = useCardList()
  useEffect(() => {
    let alive = true
    api.fetchMappingHistory(channel, market).then(result => { if (alive) setHistory(result) }).catch(e => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [channel, market])
  async function restore(id: string) {
    setBusy(true); setError(null)
    try { setJob((await api.createConfigurationImpact(channel, market, token, { restoreRevisionId: id })).jobId) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const restoreButton = (r: Revision) => <Button size="xs" disabled={busy} onClick={() => void restore(r.id)} aria-label={`See what version ${r.version} would change`}>See what changes</Button>
  return <Drawer open title={`History of the rules · ${channelLabel(channel)} · ${market}`} onClose={onClose} width={960}>
    {error && <Banner tone="danger">{error}</Banner>}
    {job ? <ImpactReview jobId={job} onApplied={onApplied} /> : <div className={styles.review}>
      <p>Go on with a check from before, or look what an older version would change. It uses the products and fields of today, and nothing changes until you switch it on.</p>
      {!history && <p role="status">Reading the history…</p>}
      {/* On a phone a table hid its last column, and that is the one with the button: there each line is a card. */}
      {history && phone && <>
        <GridCardList<Review> label="The last checks" rows={history.reviews} rowId={r => r.id} columns={REVIEW_CARD} state={history.reviews.length ? undefined : 'No check yet'}
          fields={{ createdAt: { role: 'title', draw: r => when(r.createdAt) }, status: { draw: r => stateWord(r) }, processed: { draw: r => countWord(r) }, open: { role: 'footer', draw: r => <Button asChild size="sm"><Link href={checkHref(r)}>Open the check</Link></Button> } }} />
        <GridCardList<Revision> label="Older versions of the rules" rows={history.revisions} rowId={r => r.id} columns={VERSION_CARD} state={history.revisions.length ? undefined : 'No older version yet'}
          fields={{ version: { role: 'title', draw: r => `Version ${r.version}` }, createdAt: { draw: r => when(r.createdAt) }, reason: { draw: r => reasonWord(r) }, restore: { role: 'footer', draw: r => restoreButton(r) } }} />
      </>}
      {history && !phone && <>
        <DataGrid ariaLabel="The last checks" rows={history.reviews} rowKey={r => r.id} emptyState="No check yet" columns={[
          { key: 'date', label: 'Started', render: r => when(r.createdAt) },
          { key: 'state', label: 'State', render: r => stateWord(r) },
          { key: 'progress', label: 'Products looked at', render: r => countWord(r) },
          { key: 'open', label: 'Check', render: r => <Button asChild inline variant="link"><Link href={checkHref(r)}>Open the check</Link></Button> },
        ]} />
        <DataGrid ariaLabel="Older versions of the rules" rows={history.revisions} rowKey={r => r.id} emptyState="No older version yet" columns={[
          { key: 'version', label: 'Version', render: r => r.version },
          { key: 'date', label: 'Saved', render: r => when(r.createdAt) },
          { key: 'reason', label: 'Reason', render: r => reasonWord(r) },
          { key: 'restore', label: 'Bring back', render: r => restoreButton(r) },
        ]} />
      </>}
    </div>}
  </Drawer>
}
