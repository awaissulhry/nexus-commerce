'use client'

import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { usePortalBand, usePortalFrame } from '../../shell/frame'
import { usePortalPeople } from '../../shared/account/usePortalPeople'
import { designerNamesOf, heldOf, shareRowsOf } from '../designers/model'
import { useDesignerShares } from '../designers/use-designer-shares'
import type { DesignerSharesCardModel } from '../designers/view/DesignerSharesCard'
import { useOffline } from '../orders/hooks'
import { fetchFactoryPeople, type FactoryPeople } from './api'
import { factoryRowsOf } from './model'
import { PeopleView, type PeopleViewModel } from './view/PeopleView'

/**
 * The live Your people page (owb-po4.3): the colleagues and every admin act are the shared account work (usePortalPeople, the team
 * only: no e-mail settings, no sessions here); the factory's people for the brand come from their own read, drawn only when it
 * answers. The band: Your people, Invite a person (owr-s1-7: the design's words and its plus; the admin's, held for others with who can),
 * ⋯ Ask a question. owr-s1-7: the person whose "Change" window is open. N22 (session 6): "What designers see" — the brand's shares, read
 * beside the people; the Admin's three switches.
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
  const [factoryTold, setFactoryTold] = useState(false)
  useEffect(() => {
    const control = new AbortController()
    const over = (people: FactoryPeople | null) => {
      if (control.signal.aborted) return
      setFactory(people)
      setFactoryTold(true)
    }
    fetchFactoryPeople(frame.api, control.signal).then(over, () => over(null))
    return () => control.abort()
  }, [frame.api])

  // N22: what the designers see on every order; a read that is not offered: no card.
  const shares = useDesignerShares({ api: frame.api, order: null, enabled: true })
  const offline = useOffline()
  const mayManage = shares.shares?.mayManage ?? false
  const designers: DesignerSharesCardModel | null =
    shares.state === 'off'
      ? null
      : {
          state: shares.state,
          rows: shares.shares ? shareRowsOf(shares.shares) : [],
          names: designerNamesOf(people.colleagues.rows, (factory?.people ?? []).map((person) => ({ name: person.name, role: person.role.en }))),
          admins: people.colleagues.admins,
          mayManage,
          held: heldOf({ mayManage, preview: frame.me.preview, offline, saving: shares.saving, admins: people.colleagues.admins }),
          failed: shares.failed,
          history: shares.shares?.history ?? [],
        }

  usePortalBand({
    title: t('people.title'),
    // owr-s1-11 (look r34; portal.js:146 the page's big primary): the design's big band button, and on a phone under the title in the band —
    // never the bar at the bottom.
    // Who may never invite is not shown it (the page says who does); it waits, with its reason, only for who may.
    actions: !frame.me.permissions.includes('portal.colleagues.manage') && !frame.me.preview ? [] : [{ id: 'invite', label: t('people.invite'), variant: 'primary', icon: <Plus size={16} aria-hidden />, onClick: people.openInvite, heldReason: people.inviteHeld, size: 'lg', phone: 'band' }],
  })

  return (
    <PeopleView
      model={{ slow, reading: people.colleagues.state === 'loading' || shares.state === 'loading' || !factoryTold, colleagues: people.colleagues, inviteHeld: people.inviteHeld, factory: factoryRowsOf(factory, locale), receipt, dialog: people.dialog, change, designers }}
      actions={{
        colleagues: people.colleaguesActions,
        dialogs: people.dialogActions,
        onHideReceipt: () => setReceipt(null),
        onChange: (row) => setChange(row.id),
        onCloseChange: () => setChange(null),
        designers: {
          onRetry: shares.onRetry,
          onAlways: (what, next) => {
            const open = shares.shares?.always.filter((share) => share.what === what) ?? []
            void shares.run(next ? { share: [what], stop: [] } : { share: [], stop: open })
          },
        },
      }}
    />
  )
}
