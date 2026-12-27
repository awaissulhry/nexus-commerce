'use client'

/**
 * Settings: the band "Settings › Company", the list with its four groups at the left, "Find a setting", the page at the right and
 * one save bar. The search finds single settings and jumps to the field (`?find=<id>` marks it for a moment).
 */
import { PageMark } from '@/app/_shared/PageMark'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowUpRight, ChevronRight, Lock, Plug, Search, Store } from 'lucide-react'
import { Listbox, Tabs, ToastProvider, useNarrow, type TabLinkComponent } from '@/design-system/components'
import { Input, Tag } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { usePathname as useAddress } from 'next/navigation'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { WORKSPACES_ENABLED, withoutWorkspace, workspaceFromPath } from '@/lib/workspaces/paths'
import { AreaPage, AreaShell } from '../../fulfillment/_area/AreaShell'
import { findSettings } from '../_lib/settingsIndex'
import { hrefFor, SETTINGS_AREA, settingsAt, tabsFor, type SettingsPageId } from '../_lib/settingsRoutes'
import { SettingsSaveBar, SettingsSaveBarProvider } from './SettingsSaveBar'
import './settings-frame.css'
import s from './settings.module.css'

const { groups, routes } = SETTINGS_AREA
const labelOf = (id: SettingsPageId) => routes.find((r) => r.id === id)!.label

function SideList({ page }: { page: SettingsPageId | null }) {
  const { status, has } = useAuth()
  const can = status === 'authed' ? has : undefined
  const router = useRouter(), narrow = useNarrow()
  const [q, setQ] = useState('')
  // Without a business in the address there is only the person: the other pages belong to a business.
  const alone = WORKSPACES_ENABLED && !workspaceFromPath(useAddress() ?? '')
  const shown = useMemo(() => routes.filter((r) => !alone || r.id === 'account').map((r) => ({ ...r, href: hrefFor(r.id, can) })).filter((r): r is typeof r & { href: string } => r.href !== null), [can, alone])
  const found = q.trim().length < 2 ? null : findSettings(q).filter((x) => shown.some((r) => r.id === x.page))
  const open = (x: { href: string; id: string }) => { setQ(''); router.push(`${x.href}${x.href.includes('?') ? '&' : '?'}find=${x.id}`) }
  return (
    <nav className={s.side} aria-label="Settings">
      <Input size={narrow ? 'md' : 'sm'} touch={narrow} type="search" fieldClassName={s.wide} aria-label="Find a setting" placeholder="Find a setting" leadingIcon={<Search size={14} aria-hidden />} value={q} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && found?.[0]) open(found[0]); if (e.key === 'Escape') setQ('') }} />
      {found ? (
        <ul className={s.found} aria-label="Settings found">
          {found.map((x) => <li key={`${x.page}${x.id}`}><Link className={s.hit} href={`${x.href}${x.href.includes('?') ? '&' : '?'}find=${x.id}`} onClick={() => setQ('')}><b>{x.label}</b><small>{labelOf(x.page)} <ChevronRight size={10} aria-hidden /> {x.section}</small></Link></li>)}
          {found.length === 0 && <li className={s.none}>No setting has this name.</li>}
        </ul>
      ) : narrow ? (
        <Listbox ariaLabel="Settings page" width="100%" value={page ?? ''} onChange={(v) => router.push(v === 'channels' ? '/channels' : shown.find((r) => r.id === v)!.href)}
          options={[...shown.map((r) => ({ value: r.id, label: r.label, group: groups.find((g) => g.id === r.group)!.label })), ...(alone ? [] : [{ value: 'channels', label: 'Channels', group: 'Other place' }])]} />
      ) : <>
        {groups.map((g) => { const mine = shown.filter((r) => r.group === g.id); return mine.length > 0 && (
          <div key={g.id} className={s.group}>
            <h2>{g.label}</h2>
            {mine.map((r) => <Link key={r.id} href={r.href} className={s.item} aria-current={r.id === page ? 'page' : undefined}><r.icon size={16} aria-hidden /> {r.label}</Link>)}
          </div>
        ) })}
        {alone ? <Link href="/profiles" className={`${s.item} ${s.out}`}><Store size={16} aria-hidden /> Choose a business <ArrowUpRight size={13} aria-hidden /></Link>
          : <Link href="/channels" className={`${s.item} ${s.out}`}><Plug size={16} aria-hidden /> Channels <ArrowUpRight size={13} aria-hidden /></Link>}
      </>}
    </nav>
  )
}

/** A setting that the search opened: scroll to it, give it the focus, and mark it for a moment. */
function useFound() {
  const params = useSearchParams(), find = params.get('find')
  useEffect(() => {
    if (!find) return
    // The page may still read its data: look again for a few seconds.
    let tries = 0
    const timer = window.setInterval(() => {
      const box = document.getElementById(`set-${find}`)
      if (!box && ++tries < 25) return
      window.clearInterval(timer)
      if (!box) return
      box.scrollIntoView({ block: 'center' })
      box.setAttribute('data-found', '')
      box.querySelector<HTMLElement>('input, button, textarea, a')?.focus({ preventScroll: true })
      window.setTimeout(() => box.removeAttribute('data-found'), 4_000)
    }, 200)
    return () => window.clearInterval(timer)
  }, [find])
}

export function SettingsShell({ children }: { children: ReactNode }) {
  const path = withoutWorkspace(usePathname() ?? '/settings')
  const { page, tab } = settingsAt(path)
  const { status, has } = useAuth()
  const tabs = page ? tabsFor(page, status === 'authed' ? has : undefined) : []
  useFound()
  return (
    <ToastProvider duration={8000}>
      <SettingsSaveBarProvider>
        <AreaShell area={SETTINGS_AREA}>
          <div className={s.split} data-settings-area=""><PageMark is="blue-states" />
            <SideList page={page} />
            <main className={s.main}>
              {tabs.length > 1 && (
                <div className={s.tabs}>
                  <Tabs ariaLabel={`Parts of ${labelOf(page!)}`} size="sm" overflow="scroll" linkAs={Link as unknown as TabLinkComponent} active={tab?.href ?? ''} tabs={tabs.map((t) => ({ id: t.href, label: t.label, href: t.href }))} />
                </div>
              )}
              <SettingsSaveBar />
              {/* These two bring no frame of their own: the switches of advertising, and the page that a sign-in window comes back to. */}
              {page === null || page === 'advertising' ? <div className={s.body}>{children}</div> : children}
            </main>
          </div>
        </AreaShell>
      </SettingsSaveBarProvider>
    </ToastProvider>
  )
}

/** A page of Settings: its title comes from the list; `flush` = the part takes the whole width (a table). */
export function SettingsPage({ title, subtitle, actions, flush, children }: { title: string; subtitle?: string; actions?: ReactNode; flush?: boolean; children: ReactNode }) {
  return <AreaPage title={title} subtitle={subtitle} actions={actions} kind="sheet"><div className={flush ? s.flush : s.body}>{children}</div></AreaPage>
}

/** One card of settings. `used` says where the values are used. */
export function SetCard({ title, used, action, children, id }: { title: string; used?: string; action?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className={s.card} aria-label={title} id={id ? `set-${id}` : undefined}>
      <header><h3>{title}</h3>{action}</header>
      {used && <p className={s.used}>{used}</p>}
      {children}
    </section>
  )
}
/** A setting that nothing reads today: kept, but locked and told. */
export function NotInUse({ label, value, id }: { label: string; value: string; id?: string }) {
  return (
    <div className={s.locked} id={id ? `set-${id}` : undefined}>
      <span className={s.lockedTop}>{label}</span>
      <span className={s.lockedValue}><Lock size={12} aria-hidden /> <span>{value}</span><Tag title="Nexus keeps the value, but nothing uses it today">Not in use yet</Tag></span>
    </div>
  )
}
export { s as settingsStyles }
