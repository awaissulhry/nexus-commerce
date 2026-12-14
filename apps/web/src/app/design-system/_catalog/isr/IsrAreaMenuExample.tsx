'use client'
import { useState, type MouseEvent } from 'react'
import { ArrowLeftRight, ClipboardCheck, Euro, ExternalLink, FileText, Hand, History, Layers, Lightbulb, ListChecks, Lock, RefreshCw, Users, Warehouse } from 'lucide-react'
import { BottomBar, type BottomBarLinkProps } from '@/design-system/components/BottomBar'
import { SecondaryNavCard, WorkspaceSubheader, type WorkspaceNavGroup } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import type { AreaNav } from '@/design-system/patterns/shell'

/**
 * ISR v2 W0-6: the area menu's sub-line under a row (S00), a link card in a group and outside links (R00), the note under
 * the last group (S00), and the area's phone bottom bar whose More opens the menu (S00P). The menu is drawn pinned here so
 * it shows in place. Verify light and dark, 1440 and 390 px; Tab reaches every row, the card's button and each tab.
 */
const icon = (I: typeof Lock) => <I size={16} aria-hidden />
const keep = (event: MouseEvent) => event.preventDefault()

const STOCK: WorkspaceNavGroup[] = [
  { id: 'work', label: 'Stock', hideLabel: true, items: [
    { id: 'o', label: 'Overview', href: '#overview', icon: icon(Warehouse), active: true },
    { id: 'm', label: 'Movements', href: '#movements', icon: icon(History) },
    { id: 'r', label: 'Reserved', href: '#reserved', icon: icon(Hand), badge: 41, badgeTone: 'blue' },
  ] },
  { id: 'amazon', label: 'Amazon', items: [{ id: 'f', label: 'Amazon FBA', href: '#fba', icon: icon(Lock), description: 'Read only' }] },
  { id: 'money', label: 'Money and insights', items: [
    { id: 'v', label: 'Valuation', href: '#valuation', icon: icon(Euro) },
    { id: 'i', label: 'Insights', href: '#insights', icon: icon(Lightbulb), description: 'Stockouts · slow movers · write-off', badge: 14, badgeTone: 'yellow' },
  ] },
  { id: 'channels', label: 'Channels', items: [
    { id: 's', label: 'Sync control', href: '#sync', icon: icon(RefreshCw), description: 'Modes · channel reports · push status', badge: 1, badgeTone: 'red' },
  ] },
]

const REPL: WorkspaceNavGroup[] = [
  { id: 'work', label: 'Replenishment', hideLabel: true, items: [
    { id: 's', label: 'Suggestions', href: '#suggestions', icon: icon(ListChecks), active: true, badge: 47, badgeTone: 'red' },
  ] },
  { id: 'amazon', label: 'Amazon', items: [], content: (
    <SecondaryNavCard
      title="Send to FBA"
      action={<Button asChild size="sm"><a href="#outbound-fba" onClick={keep}><ExternalLink size={14} aria-hidden />Open Outbound › FBA</a></Button>}
    >12 SKUs below their Amazon cover · 2 proposals wait. What to send, the shipments and the daily run live in Outbound.</SecondaryNavCard>
  ) },
  { id: 'elsewhere', label: 'Elsewhere in Nexus', items: [
    { id: 'po', label: 'Purchase orders', href: '#po', icon: icon(FileText) },
    { id: 'su', label: 'Suppliers', href: '#suppliers', icon: icon(Users) },
  ] },
]

const PHONE: AreaNav = {
  view: 'office',
  areas: [{ id: 'stock', label: 'Stock', href: '/stock', icon: Warehouse, sections: [{ id: 't', label: 'Stock', hideLabel: true, items: [
    { id: 'o', label: 'Stock', href: '/stock', exact: true, icon: Warehouse, phone: 'tab', ariaLabel: 'Overview' },
    { id: 't', label: 'Transfers', href: '/stock/transfers', icon: ArrowLeftRight, phone: 'tab', badge: 'transfers' },
    { id: 'c', label: 'Counts', href: '/stock/counts', icon: ClipboardCheck, phone: 'tab', badge: 'counts' },
    { id: 'l', label: 'Lots', href: '/stock/lots', icon: Layers, phone: 'tab', ariaLabel: 'Lots & recalls' },
  ] }] }],
}
const A = ({ children, onClick, ...props }: BottomBarLinkProps) => (
  <a {...props} onClick={event => { event.preventDefault(); onClick?.() }}>{children}</a>
)
const COUNTS: Record<string, number> = { transfers: 2, counts: 7 }

const OLD_PAGES = (
  <><strong>Old pages now live here</strong> (old links redirect):<br />Analytics → Valuation + Insights · Stockouts → Insights ·
    Reservations → Reserved · Control tower, Channel drift, Pool drift → Sync control</>
)

export function IsrAreaMenuExample() {
  const [menuOpen, setMenuOpen] = useState(false)
  const box = { height: 560, display: 'flex', border: '1px solid var(--nds-border-subtle)', borderRadius: 'var(--nds-radius-md)', overflow: 'hidden' }
  return (
    <div style={{ display: 'grid', gap: 'var(--nds-space-16)', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
      <div style={box}>
        <WorkspaceSubheader pinned navigationLabel="Stock navigation" title="Stock" subtitle="What we have, where it is, what it is worth"
          rowSize="roomy" groups={STOCK} onNavigate={keep} footer={OLD_PAGES} />
      </div>
      <div style={box}>
        <WorkspaceSubheader pinned navigationLabel="Replenishment navigation" title="Replenishment" subtitle="What to buy or make, how much, when"
          rowSize="roomy" groups={REPL} onNavigate={keep} />
      </div>
      <div style={{ maxWidth: 390 }}>
        {/* The phone form: More opens the area's drawer (the same menu, full width under 720 px). */}
        <WorkspaceSubheader navigationLabel="Stock menu" title="Stock" subtitle="What we have, where it is, what it is worth"
          rowSize="roomy" groups={STOCK} onNavigate={keep} footer={OLD_PAGES}
          navigationOpen={menuOpen} onNavigationOpenChange={setMenuOpen} />
        <BottomBar inline nav={PHONE} pathname="/stock" LinkComponent={A} count={key => COUNTS[key]}
          labels={{ navigation: 'Stock pages' }} onMore={() => setMenuOpen(true)} />
      </div>
    </div>
  )
}
