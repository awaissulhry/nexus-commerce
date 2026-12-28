'use client'

/** Choose a business: press the row and you are in it. Everything else a business offers here stands behind its three dots. */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Archive, ArchiveRestore, Building2, ChevronRight, MoreHorizontal, Pencil, Plug, Plus, Search, Share2 } from 'lucide-react'
import { Banner, Menu } from '@/design-system/components'
import type { MenuItemDef } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { unsavedDrafts } from '@/lib/workspaces/kept'
import { profileEntryHref, signInHref, WORKSPACES_ENABLED } from '@/lib/workspaces/paths'
import { useProfileDirectory } from '@/lib/workspaces/profile-directory'
import { TEAM_LANGS, type TeamLang } from '../_outside/languages'
import { OutsideFrame } from '../_outside/OutsideFrame'
import { signOut } from '../_outside/signIn'
import { fill } from '../_outside/teamWords'
import { useTeamLang } from '../_outside/useTeamLang'
import { useProfileScope, type BusinessProfile } from '../_shared/ProfileScope'
import { ChangeProfileStatus, CreateProfile, RenameProfile } from './dialogs'
import { mfaStepOf } from './mfaStep'
import s from '../_outside/outside.module.css'

/** Under this many a search field only stands in the way. */
const SEARCH_FROM = 6

export function ChooseBusiness({ lang: first }: { lang: TeamLang }) {
  const { lang, setLang, w } = useTeamLang(first)
  const c = w.choose
  const { user } = useAuth()
  const { activeProfile, refresh: refreshScope } = useProfileScope()
  const search = useSearchParams()
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<BusinessProfile | null>(null)
  const [changing, setChanging] = useState<BusinessProfile | null>(null)
  const [leaving, setLeaving] = useState<'busy' | 'failed' | 'unsaved' | null>(null)
  const directory = useProfileDirectory({ q: query, status: archived ? 'archived' : 'active' })
  const { profiles, error, loading } = directory
  const refresh = async () => { await Promise.all([directory.refresh(), refreshScope()]) }
  const step = mfaStepOf(user)
  const typed = query.trim()
  const many = profiles.length >= SEARCH_FROM || typed !== '' || directory.page > 1 || !!directory.nextCursor
  useEffect(() => { if (search.get('create') === '1') setCreating(true) }, [search])

  // Sent here for a page, with one business only: there is nothing to choose, so it opens. (Opened by hand, the list stays.)
  const next = search.get('next')
  const only = next !== null && !search.has('unavailable') && !search.has('create') && !step && !loading && !error && !archived && !typed && directory.page === 1 && !directory.nextCursor && profiles.length === 1 ? profiles[0] : null
  useEffect(() => { if (only) window.location.replace(profileEntryHref(only.id, next)) }, [only, next])

  const again = async (next: string, samePerson: boolean) => {
    if (!samePerson && leaving !== 'unsaved' && unsavedDrafts() > 0) { setLeaving('unsaved'); return }
    setLeaving('busy'); if (await signOut({ samePerson })) window.location.assign(next); else setLeaving('failed')
  }
  const frame = { who: 'nexus' as const, wide: true, lang, langs: TEAM_LANGS, onLang: setLang, icon: <Building2 size={24} />, foot: user ? fill(w.signedInAs, { mail: user.email }) : w.nexus }
  if (!WORKSPACES_ENABLED) return <OutsideFrame {...frame} title={c.prepared} sub={c.preparedS}><Button asChild variant="primary" size="lg" touch className={s.big}><a href="/">{c.today}</a></Button></OutsideFrame>

  if (only || (next !== null && loading && !typed && directory.page === 1 && !archived)) return <OutsideFrame {...frame} title={c.title} sub={w.loading}><div className={s.wait} aria-busy="true" /></OutsideFrame>

  const itemsOf = (profile: BusinessProfile): MenuItemDef[] => [
    ...(profile.isOwner || profile.canConnectAccounts ? [{ id: 'accounts', label: c.accounts, icon: <Plug size={15} aria-hidden />, href: `/w/${profile.id}/channels` }] : []),
    ...(profile.isOwner ? [
      { id: 'shared', label: c.shared, icon: <Share2 size={15} aria-hidden />, href: `/w/${profile.id}/settings/sharing` },
      { id: 'rename', label: c.rename, icon: <Pencil size={15} aria-hidden />, onSelect: () => setRenaming(profile) },
      { id: 'archive', label: c.archive, icon: <Archive size={15} aria-hidden />, onSelect: () => setChanging(profile) },
    ] : []),
  ]
  const row = (profile: BusinessProfile) => {
    const items = archived ? [] : itemsOf(profile)
    const inner = (
      <>
        <span className={s.logo} aria-hidden>{profile.name.trim()[0]?.toUpperCase()}</span>
        <span><b>{profile.name}</b><small>{[profile.roleNames.join(' · '), profile.id === activeProfile?.id ? c.current : ''].filter(Boolean).join(' · ')}</small></span>
      </>
    )
    return (
      <li key={profile.id} className={s.business}>
        {archived ? <span className={s.businessOpen}>{inner}</span> : <a className={s.businessOpen} href={profileEntryHref(profile.id, next)}>{inner}<ChevronRight size={18} aria-hidden /></a>}
        {archived ? <Button touch onClick={() => setChanging(profile)}><ArchiveRestore size={15} aria-hidden /> {c.restore}</Button>
          : items.length > 0 && <Menu touch align="right" label={<MoreHorizontal size={18} aria-hidden />} triggerProps={{ 'aria-label': fill(c.more, { name: profile.name }) }} items={items} />}
      </li>
    )
  }
  const firstOne = !loading && !error && !archived && !typed && directory.page === 1 && profiles.length === 0
  const nothing = !loading && !error && profiles.length === 0 && !firstOne

  return (
    <OutsideFrame {...frame} title={c.title} sub={c.sub}>
      {search.get('unavailable') === '1' && <Banner tone="warning" title={c.gone}>{c.goneS}</Banner>}
      {step === 'sign-in-again' && <Banner tone="warning" title={c.factorAgain} action={<Button variant="primary" touch heldReason={leaving === 'busy' ? w.loading : null} onClick={() => void again(signInHref(next ?? '/profiles'), true)}>{c.factorAgainB}</Button>}>{c.factorAgainS}</Banner>}
      {step === 'set-up' && <Banner tone="warning" title={c.factorSet} action={<Button asChild variant="primary" touch><a href="/settings/profile">{c.factorSet}</a></Button>}>{c.factorSetS}</Banner>}
      {error && !step && <Banner tone="danger" title={c.failed} action={<Button touch onClick={() => void refresh()}>{w.again}</Button>}>{error}</Banner>}
      {many && <Input touch value={query} maxLength={80} onChange={(event) => setQuery(event.target.value)} leadingIcon={<Search size={15} aria-hidden />} aria-label={c.search} placeholder={c.search} />}
      {loading && profiles.length === 0 && <div className={s.wait} aria-busy="true" />}
      {profiles.length > 0 && <ul className={`${s.block} ${s.lines0}`} aria-busy={loading}>{profiles.map(row)}</ul>}
      {firstOne && <section className={`${s.block} ${s.pad} ${s.form}`}><h2 className={s.h}>{c.none}</h2><p className={s.quiet}>{c.noneS}</p></section>}
      {nothing && <p className={s.quiet} role="status">{typed ? fill(c.noneFound, { q: query }) : archived ? c.noneArchived : c.noneMore}</p>}
      {(directory.page > 1 || directory.nextCursor) && (
        <nav className={s.row} aria-label={c.title}>
          <Button touch heldReason={loading ? w.loading : directory.page === 1 ? fill(c.page, { n: 1 }) : null} onClick={directory.previous}>{c.before}</Button>
          <span className={s.quiet}>{fill(c.page, { n: directory.page })}</span>
          <Button touch heldReason={loading ? w.loading : directory.nextCursor ? null : c.noneMore} onClick={directory.next}>{c.next}</Button>
        </nav>
      )}
      {!archived && <Button variant={firstOne ? 'primary' : 'secondary'} size="lg" touch className={s.big} onClick={() => setCreating(true)}><Plus size={16} aria-hidden /> {c.make}</Button>}
      <div className={s.row}>
        <Button variant="link" touch onClick={() => { setArchived(!archived); setQuery('') }}>{archived ? c.active : c.archived}</Button>
        <Button asChild variant="link" touch><a href="/settings/profile">{c.mine}</a></Button>
        <Button variant="link" touch heldReason={leaving === 'busy' ? w.loading : null} onClick={() => void again('/login', false)}>{leaving === 'unsaved' ? w.otherAnyway : w.other}</Button>
      </div>
      {leaving === 'failed' && <Banner tone="danger">{w.otherFailed}</Banner>}
      {leaving === 'unsaved' && <Banner tone="warning">{fill(w.otherUnsaved, { n: unsavedDrafts() })}</Banner>}
      {creating && <CreateProfile w={c} lang={lang} onClose={() => setCreating(false)} />}
      {renaming && <RenameProfile w={c} profile={renaming} onClose={() => setRenaming(null)} onSaved={refresh} />}
      {changing && <ChangeProfileStatus w={c} profile={changing} onClose={() => setChanging(null)} onSaved={refresh} />}
    </OutsideFrame>
  )
}
