'use client'

import { useState } from 'react'
import { MapPin } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { Modal } from '../../../../lib/i18n/ds-parts'
import { useT } from '../../../../lib/i18n/provider'
import type { Address, SiteStructure } from '../../shared/api'
import { addressDraft, addressLine, addressProblems, siteAddress, siteAtCountry, type AddressDraft } from '../../companies/model'
import { AddressFields } from '../../companies/view/AddressFields'

/** Where the site is, in one line with its press. A place that takes deliveries and has no address says what waits for it. */
export function SiteAddress({ site, manage, onOpen }: { site: SiteStructure['site']; manage: boolean; onOpen: () => void }) {
  const t = useT('admin')
  const press = manage ? (
    <Button size="sm" onClick={onOpen}>
      {t(site.address ? 'site.address.change' : 'site.address.write')}
    </Button>
  ) : undefined
  if (!site.address && site.kind !== 'OFFICE') return <Banner tone="warning" title={t('site.address.none')} action={press} />
  return (
    <div className="fw-adm-where">
      <span className="fw-adm-where-line">
        <MapPin size={14} aria-hidden />
        <span>{addressLine(site.address) ?? t('site.address.noneOffice')}</span>
      </span>
      {press}
    </div>
  )
}

/** The window that writes the address or changes it. `start`: the company's own address, for its only place, while the site has none. */
export function SiteAddressWindow({
  site,
  start,
  country,
  busy,
  problem,
  onClose,
  onSave,
}: {
  site: SiteStructure['site']
  start: Address | null
  country: string
  busy: boolean
  problem: string | null
  onClose: () => void
  onSave: (address: Address) => void
}) {
  const t = useT('admin')
  const [draft, setDraft] = useState<AddressDraft>(() => {
    const known = site.address ?? start
    return known ? addressDraft(known) : { line1: '', line2: '', postalCode: '', city: '', province: '', country }
  })
  const [filled, setFilled] = useState(!site.address && start !== null)
  const [tried, setTried] = useState(false)
  const problems = addressProblems(draft)
  const missing = Object.keys(problems).length
  const save = () => {
    setTried(true)
    const address = siteAddress(draft)
    if (missing === 0 && address && !busy) onSave(address)
  }
  return (
    <Modal
      open
      onClose={onClose}
      icon={MapPin}
      tone="blue"
      title={t('site.address.title', { name: site.name })}
      subtitle={t('site.address.hint')}
      size="md"
      busy={busy}
      footer={
        <>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" onClick={save} heldReason={busy ? t('common.saving') : tried && missing > 0 ? t('form.fixFirst', { count: missing }) : null}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form
        className="fw-adm-modal-body"
        onSubmit={(event) => {
          event.preventDefault()
          save()
        }}
      >
        {problem && <Banner tone="danger" title={t(problem)} />}
        <AddressFields
          draft={draft}
          second
          focus
          hint={filled ? t('org.field.line1Same') : undefined}
          problem={(field) => (tried && problems[field] ? t(problems[field]!) : undefined)}
          onChange={(change) => {
            setDraft({ ...draft, ...change })
            setFilled(false)
          }}
          onCountry={(next) => {
            setDraft(siteAtCountry(draft, next, filled))
            setFilled(false)
          }}
        />
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}
