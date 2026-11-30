'use client'

import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { usePortalBand, usePortalFrame } from '../../shell/frame'
import { usePortalPeople } from '../../shared/account/usePortalPeople'
import { fetchFactoryPeople, type FactoryPeople } from './api'
import { factoryRowsOf } from './model'
import { PeopleView, type PeopleViewModel } from './view/PeopleView'

/**
 * The live Your people page (owb-po4.3): the colleagues and every admin act are the shared account work (usePortalPeople, the team
 * only: no e-mail settings, no sessions here); the factory's people for the brand come from their own read, drawn only when it
 * answers. The band: Your people, Invite a person (owr-s1-7: the design's words and its plus; the admin's, held for others with who can),
 * ⋯ Ask a question. owr-s1-7: the person whose "Change" window is open.
 */
export function PeoplePage() {
  const frame = usePortalFrame()
  const t = useT('portal-account')
  const locale = useLocale()
  const [receipt, setReceipt] = useState<PeopleViewModel['receipt']>(null)
  const [change, setChange] = useState<string | null>(null)
  const people = usePortalPeople({ onReceipt: setReceipt, unsavedId: 'people-emails', parts: 'team' })

  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 1000)
    return () => window.clearTimeout(timer)
  }, [])

  // The factory's people: no answer (not built yet, refused, failed) = no card, never an empty one.
  const [factory, setFactory] = useState<FactoryPeople | null>(null)
  useEffect(() => {
    const control = new AbortController()
    fetchFactoryPeople(frame.api, control.signal).then(setFactory, () => setFactory(null))
    return () => control.abort()
  }, [frame.api])

  usePortalBand({
    title: t('people.title'),
    // owr-s1-11 (look r34; portal.js:146 the page's big primary): the design's big band button, and on a phone under the title in the band —
    // never the bar at the bottom.
    actions: [{ id: 'invite', label: t('people.invite'), variant: 'primary', icon: <Plus size={16} aria-hidden />, onClick: people.openInvite, heldReason: people.inviteHeld, size: 'lg', phone: 'band' }],
  })

  return (
    <PeopleView
      model={{ slow, colleagues: people.colleagues, inviteHeld: people.inviteHeld, factory: factoryRowsOf(factory, locale), receipt, dialog: people.dialog, change }}
      actions={{ colleagues: people.colleaguesActions, dialogs: people.dialogActions, onHideReceipt: () => setReceipt(null), onChange: (row) => setChange(row.id), onCloseChange: () => setChange(null) }}
    />
  )
}
