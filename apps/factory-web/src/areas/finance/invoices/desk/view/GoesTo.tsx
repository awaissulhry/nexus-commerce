'use client'

import { FileText, Mail } from 'lucide-react'
import { Checkbox, Select } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import type { Look } from '../api'
import { mailProblemKey, type Before } from '../model'
import '../desk.css'

/** Who an invoice goes to: a person of the customer by mail, and the tax office only where the company has a connection. */
export function GoesTo({ look, before, onBefore }: { readonly look: Look; readonly before: Before; readonly onBefore?: (next: Before) => void }) {
  const t = useT('finance-desk')
  const contact = look.mail.contacts.find((entry) => entry.id === before.contactId) ?? look.mail.contacts[0] ?? null
  const cannotMail = look.mail.contacts.length === 0 || look.mail.problem === 'NO_RIGHT'
  return (
    <div className="fw-ivd-ticks">
      <Checkbox checked={before.mail && !cannotMail} disabled={cannotMail} onChange={(event) => onBefore?.({ ...before, mail: event.target.checked })} label={<><Mail size={14} aria-hidden /> <b>{contact ? t('mail.to', { name: contact.name }) : t('mail.nobody')}</b> <span className="fw-fin-hint">{cannotMail ? t(mailProblemKey(look.mail.contacts.length === 0 ? 'NO_CONTACT' : look.mail.problem)) : t('mail.withPdf')}</span></>} />
      {before.mail && look.mail.contacts.length > 1 && (
        <Select size="sm" aria-label={t('mail.who')} value={contact?.id ?? ''} onChange={(event) => onBefore?.({ ...before, contactId: event.target.value })}>
          {look.mail.contacts.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.name} · {entry.email}
            </option>
          ))}
        </Select>
      )}
      {before.mail && !cannotMail && look.mail.problem === 'NO_MAILBOX' && <p className="fw-fin-hint">{t('mail.noMailbox')}</p>}
      {look.taxOffice === 'none' || look.taxOffice === 'accountant' ? (
        <p className="fw-fin-hint">{t(look.taxOffice === 'none' ? 'tax.none' : 'tax.accountant')}</p>
      ) : look.taxOffice ? (
        <Checkbox checked={before.taxOffice} onChange={(event) => onBefore?.({ ...before, taxOffice: event.target.checked })} label={<><FileText size={14} aria-hidden /> <b>{t('tax.name')}</b> <span className="fw-fin-hint">{t(look.taxOffice === 'practice' ? 'tax.practice' : 'tax.file')}</span></>} />
      ) : null}
      {(look.taxOffice === 'linked' || look.taxOffice === 'practice') && (look.depositsUnsent ?? []).length > 0 && <p className="fw-fin-hint">{t(before.taxOffice ? 'tax.deposits' : 'tax.depositsWait', { numbers: look.depositsUnsent!.join(', '), count: look.depositsUnsent!.length })}</p>}
      {(look.taxOffice === 'linked' || look.taxOffice === 'practice') && (look.depositsRefused ?? []).length > 0 && <p className="fw-fin-hint">{t('tax.depositsRefused', { numbers: look.depositsRefused!.join(', ') })}</p>}
    </div>
  )
}
