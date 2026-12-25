'use client'

import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Building2, Plus, Search } from 'lucide-react'
import { Banner, Card, Field } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { getBackendUrl } from '@/lib/backend-url'
import { WORKSPACES_ENABLED, profileEntryHref } from '@/lib/workspaces/paths'
import { useTheme } from '@/lib/theme/use-theme'
import { useProfileScope, type BusinessProfile } from '../_shared/ProfileScope'
import { useProfileDirectory } from '@/lib/workspaces/profile-directory'
import { TEAM } from '../_outside/teamWords'
import { ChangeProfileStatus, CreateProfile, RenameProfile } from './dialogs'
import { mfaStepOf } from './mfaStep'
import './profiles.css'

/** `inSettings`: Settings has a title above it already, so this one is of the second order. */
export default function ProfilesClient({ inSettings = false }: { inSettings?: boolean } = {}) {
  // The picker has no application top bar to restore the saved theme.
  useTheme()
  const { user } = useAuth()
  const { activeProfile, refresh: refreshScope } = useProfileScope()
  const search = useSearchParams()
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [renaming, setRenaming] = useState<BusinessProfile | null>(null)
  const [changingStatus, setChangingStatus] = useState<BusinessProfile | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const directory = useProfileDirectory({ q: query, status: showArchived ? 'archived' : 'active' })
  const { profiles, error, loading } = directory
  const refresh = async () => { await Promise.all([directory.refresh(), refreshScope()]) }
  const mfaStep = mfaStepOf(user)
  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  const signInAgain = async () => {
    setSigningOut(true); setSignOutError(null)
    const response = await fetch(`${getBackendUrl()}/api/auth/logout`, { method: 'POST' }).catch(() => null)
    if (response?.ok) { window.location.assign('/login?next=%2Fprofiles'); return }
    setSignOutError('Sign out could not be completed. Try again.')
    setSigningOut(false)
  }
  useEffect(() => { if (search.get('create') === '1') setCreating(true) }, [search])
  if (!WORKSPACES_ENABLED) return <div className="business-profiles"><Banner title="Business profiles are being prepared">Your existing workspace is on Today.</Banner><Button asChild><a href="/">Open Today</a></Button></div>
  return <div className="business-profiles">
    <header className="business-profiles-heading">
      <div><p className="business-profiles-eyebrow">Nexus Commerce · {user?.email}</p>{inSettings ? <h2 className="business-profiles-title">Your businesses</h2> : <h1>Business profiles</h1>}<p>Keep each business’s accounts, catalog, settings, and team together.</p></div>
      <Button variant="primary" onClick={() => setCreating(true)}><Plus size={16} aria-hidden />Create profile</Button>
    </header>
    {search.get('unavailable') === '1' && <Banner tone="warning" title="That profile is unavailable">Choose a profile you currently have access to.</Banner>}
    {mfaStep === 'sign-in-again' && <Banner tone="warning" title="Sign in again with your authentication code"
      action={<Button variant="primary" disabled={signingOut} onClick={() => { void signInAgain() }}>{signingOut ? 'Signing out…' : 'Sign in again'}</Button>}>
      Two-factor authentication is on for your login, but this sign-in was made without a code, so business profiles stay closed. Sign in again and enter the 6-digit code from your authenticator app.
      {signOutError && <> {signOutError}</>}
    </Banner>}
    {mfaStep === 'set-up' && <Banner tone="warning" title="Set up two-factor authentication"
      action={<Button variant="primary" asChild><a href="/settings/profile">Set up two-factor</a></Button>}>
      Your login must use two-factor authentication before business profiles open. Set it up in Personal settings; you can continue right after.
    </Banner>}
    {error && !mfaStep && <Banner tone="danger" title="Profiles could not be loaded" action={<Button onClick={() => { void refresh() }}>Retry</Button>}>{error}</Banner>}
    <Field label="Search business profiles"><Input value={query} maxLength={80} onChange={event => setQuery(event.target.value)} leadingIcon={<Search size={15} aria-hidden />} placeholder="Search by business name" /></Field>
    <div><Button variant={showArchived ? 'secondary' : 'primary'} onClick={() => setShowArchived(false)} aria-pressed={!showArchived}>Active profiles</Button> <Button variant={showArchived ? 'primary' : 'secondary'} onClick={() => setShowArchived(true)} aria-pressed={showArchived}>Archived profiles</Button></div>
    {loading && <p role="status">Loading your business profiles…</p>}
    {!loading && !error && !showArchived && !query.trim() && directory.page === 1 && profiles.length === 0 && <Card header="Create your first business profile" description="One login can manage several businesses." padded><p>For example, create your shop, then connect its Amazon and eBay accounts. Create another profile for a business that needs its own catalog and settings.</p><Button variant="primary" onClick={() => setCreating(true)}>Create business profile</Button></Card>}
    <div className="business-profiles-grid" aria-busy={loading}>
      {profiles.map(profile => <Card key={profile.id} header={<><Building2 size={17} aria-hidden /> {profile.name}</>} description={`${showArchived ? 'Archived · ' : ''}${profile.roleNames.join(' · ')}${profile.id === activeProfile?.id ? ' · Current profile' : ''}`}>
        <div className="business-profile-actions">
          {showArchived ? <Button onClick={() => setChangingStatus(profile)}>Restore profile</Button> : <>
          <Button variant="primary" asChild><a href={profileEntryHref(profile.id, search.get('next'))}>Open profile</a></Button>
          {(profile.isOwner || profile.canConnectAccounts) && <Button asChild><a href={`/w/${profile.id}/channels`}>Connected accounts</a></Button>}
          {profile.isOwner && <Button asChild><a href={`/w/${profile.id}/settings/sharing`}>Shared products</a></Button>}
          {profile.isOwner && <><Button variant="quiet" onClick={() => setRenaming(profile)}>Rename</Button><Button variant="quiet" onClick={() => setChangingStatus(profile)}>Archive</Button></>}
          </>}
        </div>
      </Card>)}
    </div>
    {!loading && !error && profiles.length === 0 && (query.trim() || showArchived || directory.page > 1) && <p role="status">{query.trim() ? `No profiles match “${query}”.` : showArchived ? 'No archived profiles.' : 'No more profiles on this page.'}</p>}
    {(directory.page > 1 || directory.nextCursor) && <nav aria-label="Business profile pages" className="business-profile-actions">
      <Button disabled={loading || directory.page === 1} onClick={directory.previous}>Previous</Button><span>Page {directory.page}</span><Button disabled={loading || !directory.nextCursor} onClick={directory.next}>Next</Button>
    </nav>}
    <div><Button variant="quiet" asChild><a href="/settings/profile">Personal settings</a></Button></div>
    {creating && <CreateProfile w={TEAM.en.choose} onClose={() => setCreating(false)} />}
    {renaming && <RenameProfile w={TEAM.en.choose} profile={renaming} onClose={() => setRenaming(null)} onSaved={refresh} />}
    {changingStatus && <ChangeProfileStatus w={TEAM.en.choose} profile={changingStatus} onClose={() => setChangingStatus(null)} onSaved={refresh} />}
  </div>
}
