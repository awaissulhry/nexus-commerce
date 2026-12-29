'use client'

/** Ads settings › Who may do what: the rights for the ads by role, only to look at; people, logins and rights are changed in Commerce. Below: who changed a setting, and a way back for the limits. */
import { useEffect, useMemo, useState } from 'react'
import { Bot, Check, ExternalLink, UserRound, X } from 'lucide-react'
import type { AdsLimitRow, AdsLimitsAnswer } from '@nexus/shared/ads-settings'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { Banner } from '@/design-system/components'
import { Button, Skeleton, Tag } from '@/design-system/primitives'
import { usePermission } from '@/lib/auth/AuthProvider'
import { useWorkspaceId } from '@/lib/workspaces/useWorkspace'
import { AdsLink, marketName } from '../_frame'
import { IconTile } from '../_insight/parts'
import { Card } from '../_parts/Card'
import { NotRead } from '../_parts/states'
import { Table } from '../_parts/Table'
import { plainWords } from '../_shared/serverWords'
import { plural } from '../_today/values'
import { whenCap } from '../campaigns/_manager/format'
import { useRead } from '../campaigns/_manager/read'
import { strategyApi, StrategyError, type HistoryVersion, type StrategyChangeBody, type StrategyPreview } from '../rules-automation/control-room/strategy/strategyApi'
import { bodyOf, LookAndSave } from './LimitWindow'
import { lineName } from './limitWords'
import { backValues, rolesAt, rolesOf, settingsLog, type Control, type LogLine, type RolesAnswer } from './peopleWords'

/** The plain rights, each with all it needs on the server. */
const RIGHTS: ReadonlyArray<{ label: string; needs: readonly string[] }> = [
  { label: 'Sees ads and money', needs: [FEATURES.adsView, FIELDS.financialsAdspendView] }, { label: 'Changes bids, budgets, campaigns', needs: [FEATURES.adsCampaignsManage, FEATURES.adsBidsEdit, FEATURES.adsBudgetsEdit] }, { label: 'Changes rules and says yes', needs: [FEATURES.adsAutomationManage] }, { label: 'Allows Nexus more', needs: [FEATURES.adsAutomationManage, FEATURES.settingsSecurityManage] }, { label: 'Connects shops', needs: [FEATURES.adsConnect] },
]
const Yes = ({ on, some }: { on: boolean; some?: boolean }) => (on ? <span className="ads-check ok"><Check size={15} aria-hidden /><span>Yes</span></span> : some ? <Tag>In part</Tag> : <span className="ads-muted"><X size={14} aria-hidden /> No</span>)

export function People() {
  const roles = useRead<RolesAnswer>(rolesAt(useWorkspaceId())), limits = useRead<AdsLimitsAnswer>('/advertising/ads-settings/limits'), controls = useRead<{ rows: Control[] }>('/advertising/control-room/control-changes?days=30&limit=60'), may = usePermission(FEATURES.adsAutomationManage), held = may ? null : 'Needs the permission to change the automation'
  const [versions, setVersions] = useState<Record<string, HistoryVersion[]> | null>(null), [unread, setUnread] = useState<string[]>([]), [round, setRound] = useState(0), [back, setBack] = useState<{ row: AdsLimitRow; look: { body: StrategyChangeBody; preview: StrategyPreview } } | null>(null), [error, setError] = useState<string | null>(null), [all, setAll] = useState(false), codes = limits.data?.markets.map((m) => m.code).join(',') ?? ''
  useEffect(() => { if (!codes) return; let live = true; void Promise.all(codes.split(',').map(async (m) => { try { return [m, await strategyApi.history(m)] as const } catch { return [m, null] as const } })).then((r) => { if (!live) return; setUnread(r.filter(([, v]) => !v).map(([m]) => marketName(m))); setVersions(Object.fromEntries(r.map(([m, v]) => [m, v ?? []]))) }); return () => { live = false } }, [codes, round])
  const log = useMemo(() => (limits.data && versions && (controls.data || controls.error) ? settingsLog(versions, limits.data.rows, controls.data?.rows ?? []) : null), [versions, limits.data, controls.data, controls.error]), shown = all ? log : log?.slice(0, 12)
  const ask = async (l: LogLine) => { setError(null); const row = l.limit!.row, values = backValues(l.limit!.version); try { const body = bodyOf(row, { op: 'set', values, expectVersion: row.version }); setBack({ row, look: { body, preview: await strategyApi.preview(body) } }) } catch (e) { setError(e instanceof StrategyError && e.code === 'version_moved' ? 'Somebody changed these limits a moment ago. Read the page again.' : plainWords(e instanceof Error ? e.message : String(e))) } }
  return (
    <>
      <Card title="Rights" sub="A right counts for all pages of Nexus Advertising. You see them here; you change them in Commerce." right={<Button size="sm" asChild><AdsLink href="/settings/team">People and logins in Commerce <ExternalLink size={12} aria-hidden /></AdsLink></Button>}>
        {roles.denied && !roles.data ? <Banner tone="info" title="You may not see the roles of this business">Only a person who may manage roles sees who may do what. What you may do yourself stands on each button: a button that you may not press says why.</Banner> : roles.error && !roles.data ? <NotRead what="The rights" onRetry={() => roles.again()}>They did not change. {roles.error}</NotRead> : !roles.data ? <Skeleton height={240} />
          : <Table label="Rights" columns={['Who', ...RIGHTS.map((r) => r.label)]} widths={['24%', '15%', '17%', '16%', '14%', '14%']} rows={[...rolesOf(roles.data).map((r) => ({ id: r.id, cells: [<span key="n" className="ads-row tight"><IconTile tone="neutral"><UserRound size={16} /></IconTile><span className="ads-two-line ads-i-long"><b>{r.name}</b><em>{plural(r.memberCount, 'person', 'people')}</em></span></span>, ...RIGHTS.map((x) => { const has = x.needs.filter((p) => r.permissions.includes(p)).length; return <Yes key={x.label} on={r.isOwner || has === x.needs.length} some={has > 0} /> })] })),
            { id: 'claude', cells: [<span key="n" className="ads-row tight"><IconTile tone="info"><Bot size={16} /></IconTile><span className="ads-two-line ads-i-long"><b>Claude</b><em>In a chat with you</em></span></span>, <Yes key="1" on />, <Tag key="2" tone="info">As you set it</Tag>, <Tag key="3" tone="info">As you set it</Tag>, <Tag key="4">Asks you first</Tag>, <Tag key="5">Never</Tag>] }]} />}
        <div className="ads-row"><span className="ads-sub ads-grow">To allow Nexus more (a higher limit) a person needs “Allows Nexus more”. To allow it less, “Changes rules” is enough. A role without people is not in this list.</span><Button size="sm" asChild><AdsLink href="/marketing/ads/rules-automation/control-room?open=claude">What Claude may do, kind by kind</AdsLink></Button></div>
      </Card>
      <Card title="Who changed the settings" sub="Limits and switches, 30 days. All changes of ads are in the Change log." right={<Button size="sm" asChild><AdsLink href="/marketing/ads/changelog">Change log</AdsLink></Button>}>
        {error && <Banner tone="danger" title="It did not work" onDismiss={() => setError(null)}>{error}</Banner>}
        {(limits.error && !limits.data) || controls.error || unread.length > 0 ? <NotRead what={[limits.error && !limits.data ? 'The limits' : null, controls.error ? 'The switches' : null, ...unread.map((m) => `The limits of ${m}`)].filter(Boolean).join(', ')} onRetry={() => { limits.again(); controls.again(); setRound((n) => n + 1) }}>These changes are missing in the list.</NotRead> : null}
        {!log ? (limits.error && !limits.data ? null : <Skeleton height={240} />) : !log.length ? <p className="ads-sub">Nobody changed a limit or a switch in 30 days.</p>
          : <Table narrow label="Changes of settings" columns={['When', 'Who', 'Where', 'What', '']} widths={['15%', '16%', '20%', 'auto', '126px']} align={[undefined, undefined, undefined, undefined, 'right']} rows={shown!.map((l) => ({ id: l.id, cells: [whenCap(l.at), l.by, l.where, <b key="b" className="ads-i-raw">{l.what}</b>, l.limit && Object.keys(backValues(l.limit.version)).length > 0 ? <Button key="t" size="sm" heldReason={held} onClick={() => void ask(l)}>Take back…</Button> : <Button key="o" size="sm" asChild><AdsLink href={l.href}>Open</AdsLink></Button>] }))} />}
        {log && log.length > 12 && <div className="ads-row"><Button size="sm" variant="link" onClick={() => setAll(!all)}>{all ? 'Show the newest 12' : `Show all ${log.length}`}</Button></div>}
      </Card>
      {back && <LookAndSave look={back.look} name={lineName(back.row)} currency={back.row.currency} onClose={(done) => { setBack(null); if (done) { limits.again(); setRound((n) => n + 1) } }} />}
    </>
  )
}
