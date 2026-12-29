'use client'

import { useState } from 'react'
import { Banner } from '@nexus/ui/components'
import { Button, RadioCard } from '@nexus/ui/primitives'
import { Modal } from '../../../../../lib/i18n/ds-parts'
import { useT } from '../../../../../lib/i18n/provider'
import type { WorkChange } from '../api'
import type { PassOn } from '../model'

/** Passes the mail on; resolves null when it went, else why not (a key of `mail-depth`). */
export type PassMail = (change: WorkChange) => Promise<string | null>

/**
 * "Pass it on": all a person does with a mail of a customer they do not look after. A colleague of its team inbox, or another team
 * inbox (one choice alone is chosen already); when there is nobody to choose, why, and that nothing is to be done. A refusal stands in
 * the window, where another choice is made. One window for a team inbox's queue and for Mail to sort; it draws and fetches nothing.
 */
export function PassOnDialog({ to, busy, onPass, onClose }: { to: PassOn; busy: boolean; onPass?: PassMail; onClose: () => void }) {
  const t = useT('mail-depth')
  const only = to.people.length + to.inboxes.length === 1 ? (to.people[0] ? `person:${to.people[0].id}` : `inbox:${to.inboxes[0]!.id}`) : null
  const [picked, setPicked] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const chosen = picked ?? only
  const held = busy ? t('inbox.held.busy') : chosen === null ? t('passOn.held') : null
  const go = () => {
    if (held || chosen === null) return
    const [kind, id] = [chosen.slice(0, chosen.indexOf(':')), chosen.slice(chosen.indexOf(':') + 1)]
    setProblem(null)
    void onPass?.(kind === 'person' ? { kind: 'assignee', assigneeId: id } : { kind: 'move', teamInboxId: id }).then((why) => (why === null ? onClose() : setProblem(why)))
  }
  const choice = (value: string, title: string, description?: string) => (
    <RadioCard key={value} variant="row" name="fw-tin-pass" value={value} checked={chosen === value} selected={chosen === value} onChange={() => setPicked(value)} title={title} description={description} />
  )
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={t('passOn.line')}
      footer={
        to.none ? (
          <Button onClick={onClose}>{t('passOn.close')}</Button>
        ) : (
          <>
            <Button onClick={onClose}>{t('dialog.cancel')}</Button>
            <Button variant="primary" heldReason={held} onClick={go}>
              {t('passOn.go')}
            </Button>
          </>
        )
      }
    >
      <div className="fw-tin-choices">
        {problem && <Banner tone="danger" title={t(problem)} />}
        <p className="fw-tin-sub">{t('passOn.body')}</p>
        {to.none && <p className="fw-tin-sub">{t(to.none)}</p>}
        {to.people.length > 0 && (
          <fieldset className="fw-tin-choices">
            <legend className="fw-tin-sub">{t('passOn.people', { name: to.inbox?.name ?? '' })}</legend>
            {to.people.map((person) => choice(`person:${person.id}`, person.name))}
          </fieldset>
        )}
        {to.inboxes.length > 0 && (
          <fieldset className="fw-tin-choices">
            <legend className="fw-tin-sub">{t(to.inbox ? 'passOn.otherInbox' : 'passOn.inbox')}</legend>
            {to.inboxes.map((inbox) => choice(`inbox:${inbox.id}`, inbox.name, inbox.members.map((member) => member.name).join(', ') || undefined))}
          </fieldset>
        )}
      </div>
    </Modal>
  )
}
