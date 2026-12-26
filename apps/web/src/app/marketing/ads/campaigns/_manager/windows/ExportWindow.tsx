'use client'

/** Take the list out: as it stands here, as Amazon's Excel sheet to change many, or as eBay's file, which can come back in. */
import dynamic from 'next/dynamic'
import { useState } from 'react'
import { Download, FileSpreadsheet, Upload } from 'lucide-react'
import type { AdsManagerAnswer, AdsManagerLine } from '@nexus/shared/ads-manager'
import { Banner, Modal } from '@/design-system/components'
import { Button } from '@/design-system/primitives'
import { Go } from '../parts'
import { getBackendUrl } from '@/lib/backend-url'
import { useRouter } from '@/lib/workspaces/navigation'
import { count, unitsOf } from '../format'
import { LEVEL_WORDS } from '../levels'
import { getJson, linesPath, noteChange } from '../read'
import type { WindowProps } from './Windows'

const ExportScopeModal = dynamic(() => import('../../../bulk/ExportScopeModal').then((m) => m.ExportScopeModal), { ssr: false })
const ImportCsvModal = dynamic(() => import('../../../ebay/_modals/ImportCsvModal').then((m) => m.ImportCsvModal), { ssr: false })

/** One line of the file. Every number in its plain form, so a sheet can count with it. Pure. */
export function csvRow(l: AdsManagerLine): Array<string | number | null> {
  if (l.level === 'products') return [l.name, l.sku, '', '', '', '', (l.cost ?? []).flatMap((c) => (c.spendCents === undefined ? [] : [`${(c.spendCents / unitsOf(c.currency)).toFixed(2)} ${c.currency}`])).join(' + '), l.sales.flatMap((s) => (s.salesCents === undefined ? [] : [`${s.channel} ${(s.salesCents / unitsOf(s.currency)).toFixed(2)} ${s.currency}`])).join(' + '), null, l.orders, l.clicks, l.views, null]
  const n = l.numbers, m = (x: number | null | undefined) => (x == null ? null : Number((x / unitsOf(l.currency ?? 'EUR')).toFixed(2)))
  return [l.name, l.id, l.channel, l.market, 'status' in l ? l.status : '', 'campaign' in l ? l.campaign?.name ?? '' : '', m(n.spendCents), m(n.salesCents), n.acos ?? null, n.orders, n.clicks, n.views, l.currency]
}
export const CSV_HEAD = ['Name', 'Id', 'Channel', 'Market', 'Status', 'Campaign', 'Spend', 'Sales', 'ACoS %', 'Orders', 'Clicks', 'Views', 'Currency']
const cell = (v: string | number | null): string => { const s = v == null ? '' : String(v); const safe = /^[=+\-@\t]/.test(s) && typeof v === 'string' ? `'${s}` : s; return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe }
export const csvText = (rows: Array<Array<string | number | null>>): string => `\uFEFF${[CSV_HEAD, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}`
/** At most this many lines in one file from here; the reports take larger ones. */
const MOST = 5000

export function ExportWindow({ view, query, answer, onClose, onChanged }: WindowProps) {
  const router = useRouter()
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [sub, setSub] = useState<'excel' | 'import' | null>(null), [ids, setIds] = useState<string[]>([])
  const total = answer?.page.lines ?? 0, noun = LEVEL_WORDS[view.level].many
  const all = async (most: number) => { const out: AdsManagerLine[] = []; for (let page = 1, pages = 1; page <= pages && out.length < most; page++) { const a = await getJson<AdsManagerAnswer>(linesPath({ ...view, page, size: 200 }, query)); out.push(...a.lines); pages = a.page.pages } return out.slice(0, most) }
  const run = (work: () => Promise<void>) => { setBusy(true); setError(null); work().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false)) }
  const list = () => run(async () => {
    const text = csvText((await all(MOST)).map(csvRow)), url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })), a = document.createElement('a')
    a.href = url; a.download = `ads-${view.level}-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(url)
  })
  const excel = () => run(async () => { const camps = view.level === 'campaigns' ? await all(5000) : []; setIds(camps.flatMap((l) => (l.level === 'campaigns' && l.channel === 'AMAZON' ? [l.id] : []))); setSub('excel') })
  if (sub === 'excel') return <ExportScopeModal open onClose={onClose} api={(path) => `${getBackendUrl()}/api/advertising${path}`} grid={ids.length ? { viewIds: ids, selectedIds: [], viewLabel: 'What I see in the Ad Manager' } : undefined} />
  if (sub === 'import') return <ImportCsvModal open onClose={onClose} onDone={() => { noteChange(); onChanged([]) }} />
  return (
    <Modal className="am-win" open onClose={onClose} size="md" title="Export or change in Excel" footer={<><span className="am-grow" /><Button onClick={onClose}>Close</Button></>}>
      <div className="am-col am-gap">
        <div className="am-door"><Download size={18} aria-hidden /><span><b>This list</b><em>The {count(Math.min(MOST, total))} {noun} that fit your filters{total > MOST ? `, the first ${count(MOST)} of ${count(total)}` : ''}, with their numbers. CSV: every sheet opens it.</em></span><Go size="sm" busy={busy} onClick={list}>Download</Go></div>
        <div className="am-door"><FileSpreadsheet size={18} aria-hidden /><span><b>Amazon, to change many in Excel</b><em>Amazon’s own sheet. Change it, bring it back, look, send.</em></span><Go size="sm" busy={busy} onClick={excel}>Choose…</Go></div>
        <div className="am-door"><FileSpreadsheet size={18} aria-hidden /><span><b>eBay, CSV</b><em>All eBay campaigns with rates and budgets. The same file can come back with changes.</em></span><span className="am-row am-tight"><Button size="sm" onClick={() => window.open(`${getBackendUrl()}/api/ebay-ads/export.csv`, '_blank', 'noopener')}><Download size={13} aria-hidden /> Download</Button><Button size="sm" onClick={() => setSub('import')}><Upload size={13} aria-hidden /> Bring back…</Button></span></div>
        <p className="am-sub">Files you brought in before, and how to take one back: <Button variant="link" inline onClick={() => router.push('/marketing/ads/bulk')}>Excel</Button></p>
        {error && <Banner tone="danger" title="The file could not be made">{error}</Banner>}
      </div>
    </Modal>
  )
}
