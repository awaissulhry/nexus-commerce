'use client'

/** Ads settings: the one home of all settings of Nexus Advertising. What changes every day is in the Control room; here is what changes rarely. */
import { Tabs } from '@/design-system/components'
import { AdsPage } from '../_frame'
import { useAddress } from '../_today/useAddress'
import { Alerts } from './Alerts'
import { Automation } from './Automation'
import { Connections } from './Connections'
import { Limits } from './Limits'
import { People } from './People'
import { Start } from './Start'
import { Trust } from './Trust'
import '../campaigns/_manager/manager.css'
import '../_insight/insight.css'

const TABS = [
  { id: 'start', label: 'Start here', title: 'Ads settings', sub: 'Five small steps, then Nexus can work for you.' }, { id: 'connections', label: 'Connections', title: 'Connections', sub: 'Which shops Nexus reads, and where it may change ads.' },
  { id: 'trust', label: 'Trust', title: 'Trust', sub: 'Is it the same here and at the shops?' }, { id: 'limits', label: 'Limits', title: 'Limits', sub: 'How far Nexus may go. No rule, plan or helper goes past them.' },
  { id: 'automation', label: 'Automation', title: 'Automation', sub: 'What Nexus does alone, and how it takes a bad change back.' }, { id: 'alerts', label: 'Alerts and messages', title: 'Alerts and messages', sub: 'What Nexus tells you, and how.' }, { id: 'people', label: 'Who may do what', title: 'Who may do what', sub: 'Who sees the ads, and who may change them.' },
] as const

export function Settings() {
  const [q, put] = useAddress(), t = TABS.find((x) => x.id === q.get('tab')) ?? TABS[0], part = { q, put }
  return (
    <AdsPage crumb={t.id === 'start' ? undefined : t.label} title={t.title} subtitle={t.sub}>
      <Tabs size="lg" overflow="scroll" ariaLabel="Ads settings" active={t.id} onChange={(id) => put({ tab: id === 'start' ? null : id, open: null, ltab: null, view: null, ask: null }, true)} tabs={TABS.map((x) => ({ id: x.id, label: x.label }))} />
      {t.id === 'start' ? <Start /> : t.id === 'connections' ? <Connections {...part} /> : t.id === 'trust' ? <Trust {...part} /> : t.id === 'limits' ? <Limits {...part} /> : t.id === 'automation' ? <Automation /> : t.id === 'alerts' ? <Alerts /> : <People />}
    </AdsPage>
  )
}
