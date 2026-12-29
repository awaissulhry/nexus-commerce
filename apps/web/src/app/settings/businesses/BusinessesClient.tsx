'use client'

/**
 * Settings › Businesses: every business this person can open, one row for each, with what an owner can do with it. New build of
 * 25 December 2026; every action of the cards before is here. Where nobody has chosen a business yet, `profiles/ChooseBusiness.tsx` stands.
 */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { ArchiveRestore, Plus } from 'lucide-react'
import { Banner, EmptyState } from '@/design-system/components'
import { Button, FilterChip, Input, Pill, Skeleton } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { profileEntryHref, signInHref, WORKSPACES_ENABLED } from '@/lib/workspaces/paths'
import { useProfileDirectory } from '@/lib/workspaces/profile-directory'
import { signOut } from '../../_outside/signIn'
import { fill, TEAM } from '../../_outside/teamWords'
import { useProfileScope, type BusinessProfile } from '../../_shared/ProfileScope'
import { ChangeProfileStatus, CreateProfile, RenameProfile } from '../../profiles/dialogs'
import { mfaStepOf } from '../../profiles/mfaStep'
import { Line, Lines, partStyles as p } from '../_parts/Lines'
import { SettingsPage } from '../_shell/SettingsShell'

const W = TEAM.en, c = W.choose

export function BusinessesClient() {
  const { user } = useAuth(), { activeProfile, refresh: refreshScope } = useProfileScope(), search = useSearchParams(), next = search?.get('next') ?? null
  const [query, setQuery] = useState(''), [archived, setArchived] = useState(false), [creating, setCreating] = useState(false), [leaving, setLeaving] = useState<'busy' | 'failed' | null>(null)
  const [renaming, setRenaming] = useState<BusinessProfile | null>(null), [changing, setChanging] = useState<BusinessProfile | null>(null)
  const list = useProfileDirectory({ q: query, status: archived ? 'archived' : 'active' }), { profiles, error, loading } = list, step = mfaStepOf(user), typed = query.trim()
  const refresh = async () => { await Promise.all([list.refresh(), refreshScope()]) }
  useEffect(() => { if (search?.get('create') === '1') setCreating(true) }, [search])
  const again = async () => { setLeaving('busy'); if (await signOut({ samePerson: true })) window.location.assign(signInHref('/settings/businesses')); else setLeaving('failed') }
  const make = <Button size="sm" variant="primary" onClick={() => setCreating(true)}><Plus size={13} aria-hidden /> {c.make}</Button>
  if (!WORKSPACES_ENABLED) return <SettingsPage title="Businesses"><EmptyState title={c.prepared} description={c.preparedS} action={<Button asChild><a href="/">{c.today}</a></Button>} /></SettingsPage>
  return (
    <SettingsPage title="Businesses" subtitle="Each business has its own shops, products and settings." actions={make}>
      <div className={p.stack}>
        {search?.get('unavailable') === '1' && <Banner tone="warning" title={c.gone}>{c.goneS}</Banner>}
        {step === 'sign-in-again' && <Banner tone="warning" title={c.factorAgain} action={<Button size="sm" variant="primary" heldReason={leaving === 'busy' ? W.loading : null} onClick={() => void again()}>{c.factorAgainB}</Button>}>{c.factorAgainS} {leaving === 'failed' && W.otherFailed}</Banner>}
        {step === 'set-up' && <Banner tone="warning" title={c.factorSet} action={<Button size="sm" variant="primary" asChild><a href="/settings/profile">{c.factorSet}</a></Button>}>{c.factorSetS}</Banner>}
        {error && !step && <Banner tone="danger" title={c.failed} action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>{error}</Banner>}
        <div className={p.above}>
          <Input type="search" size="sm" fieldClassName={p.search} value={query} maxLength={80} aria-label={c.search} placeholder={c.search} onChange={(event) => setQuery(event.target.value)} />
          <FilterChip pressed={!archived} onClick={() => setArchived(false)}>In use</FilterChip>
          <FilterChip pressed={archived} onClick={() => setArchived(true)}>Archived</FilterChip>
          <span className={p.count}>{!loading && profiles.length > 0 && list.page === 1 && !list.nextCursor && `${profiles.length} ${profiles.length === 1 ? 'business' : 'businesses'}`}</span>
        </div>
        {loading && !profiles.length && <Skeleton height={104} />}
        {!loading && !error && !profiles.length && (typed ? <EmptyState title={fill(c.noneFound, { q: typed })} action={<Button size="sm" onClick={() => setQuery('')}>Show all businesses</Button>} />
          : archived ? <EmptyState title={c.noneArchived} /> : list.page > 1 ? <EmptyState title={c.noneMore} /> : <EmptyState title={c.none} description={c.noneS} action={make} />)}
        {profiles.length > 0 && <Lines label="Businesses">{profiles.map((one) => { const here = one.id === activeProfile?.id; return (
          <Line key={one.id} name={one.name} state={here && <Pill size="sm" dot tone="success">You are here</Pill>} facts={<span>{one.roleNames.join(', ')}</span>} quiet={archived}>
            {archived ? <Button size="sm" heldReason={one.isOwner ? null : 'Only an owner can bring it back.'} onClick={() => setChanging(one)}><ArchiveRestore size={13} aria-hidden /> {c.restore}…</Button> : <>
              {one.isOwner && <><Button size="sm" variant="quiet" onClick={() => setRenaming(one)}>{c.rename}…</Button><Button size="sm" variant="quiet" onClick={() => setChanging(one)}>{c.archive}…</Button></>}
              {one.isOwner && <Button size="sm" variant="quiet" asChild><a href={`/w/${one.id}/settings/sharing`}>{c.shared}</a></Button>}
              {(one.isOwner || one.canConnectAccounts) && <Button size="sm" variant="quiet" asChild><a href={`/w/${one.id}/channels`}>Channels</a></Button>}
              <Button size="sm" asChild={!here} heldReason={here ? 'You are in it now.' : null}>{here ? c.open : <a href={profileEntryHref(one.id, next)}>{c.open}</a>}</Button>
            </>}
          </Line>
        ) })}</Lines>}
        {(list.page > 1 || list.nextCursor) && <nav className={p.above} aria-label="Pages of businesses">
          <Button size="sm" heldReason={loading ? 'Reading…' : list.page === 1 ? 'This is the first page.' : null} onClick={list.previous}>{c.before}</Button><span className={p.count}>{fill(c.page, { n: list.page })}</span>
          <Button size="sm" heldReason={loading ? 'Reading…' : list.nextCursor ? null : 'This is the last page.'} onClick={list.next}>{c.next}</Button>
        </nav>}
      </div>
      {creating && <CreateProfile w={c} onClose={() => setCreating(false)} />}
      {renaming && <RenameProfile w={c} profile={renaming} onClose={() => setRenaming(null)} onSaved={refresh} />}
      {changing && <ChangeProfileStatus w={c} profile={changing} onClose={() => setChanging(null)} onSaved={refresh} />}
    </SettingsPage>
  )
}
