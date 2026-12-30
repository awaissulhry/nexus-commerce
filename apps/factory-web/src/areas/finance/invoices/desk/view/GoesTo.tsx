'use client'

import { FileText, Mail } from 'lucide-react'
import { Checkbox } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import type { Look } from '../api'
import { goesToTaxOffice, linkStopped, mailProblemKey, type Before } from '../model'
import { noPricesFor, offered, type NoPrices } from '../../../../../lib/no-prices/model'
import { NoPricesStop } from '../../../../../lib/no-prices/NoPrices'
import { WhoSelect } from './WhoSelect'
import '../desk.css'

/** Who an invoice goes to: a person of the customer by mail, and the tax office only where the company has a connection. */
export function GoesTo({ look, before, noPrices = null, onBefore }: { readonly look: Look; readonly before: Before; readonly noPrices?: NoPrices | null; readonly onBefore?: (next: Before) => void }) {
  const t = useT('finance-desk')
  const people = offered(look.mail.contacts, noPrices)
  const contact = people.find((entry) => entry.reader.id === before.contactId)?.reader ?? look.mail.contacts[0] ?? null
  // Named by hand, or nobody else is there: said before the press.
  const held = noPricesFor(noPrices, { contactId: contact?.id }) ?? (look.mail.contacts.length === 0 ? (noPrices?.people[0] ?? null) : null)
  const cannotMail = look.mail.contacts.length === 0 || look.mail.problem === 'NO_RIGHT'
  return (
    <div className="fw-ivd-ticks">
      {look.mail.problem === 'OUR_OWN' ? <p className="fw-fin-hint">{t('mail.why.OUR_OWN')}</p> : <Checkbox checked={before.mail && !cannotMail} disabled={cannotMail} onChange={(event) => onBefore?.({ ...before, mail: event.target.checked })} label={<><Mail size={14} aria-hidden /> <b>{contact ? t('mail.to', { name: contact.name }) : t('mail.nobody')}</b> <span className="fw-fin-hint">{!cannotMail ? t('mail.withPdf') : held ? null : t(mailProblemKey(look.mail.contacts.length === 0 ? 'NO_CONTACT' : look.mail.problem))}</span></>} />}
      {before.mail && look.mail.contacts.length > 0 && people.length > 1 && <WhoSelect people={people} value={contact?.id ?? ''} onPick={(contactId) => onBefore?.({ ...before, contactId })} />}
      {held && noPrices && (before.mail || cannotMail) && look.mail.problem !== 'NO_RIGHT' && look.mail.problem !== 'OUR_OWN' && <NoPricesStop person={held} noPrices={noPrices} others={look.mail.contacts} onPick={(contactId) => onBefore?.({ ...before, contactId })} />}
      {before.mail && !cannotMail && look.mail.problem === 'NO_MAILBOX' && <p className="fw-fin-hint">{t('mail.noMailbox')}</p>}
      {look.taxOffice === 'none' || look.taxOffice === 'accountant' ? (
        <p className="fw-fin-hint">{t(look.taxOffice === 'none' ? 'tax.none' : 'tax.accountant')}</p>
      ) : linkStopped(look) ? (
        <>
          <p className="fw-fin-hint">{t(`tax.${linkStopped(look)!}`)}</p>
          <Checkbox checked={before.taxOffice === false} onChange={(event) => onBefore?.({ ...before, taxOffice: event.target.checked ? false : null })} label={t('tax.customerOnlyTick')} />
        </>
      ) : look.taxOffice ? (
        <Checkbox checked={goesToTaxOffice(look, before)} onChange={(event) => onBefore?.({ ...before, taxOffice: event.target.checked })} label={<><FileText size={14} aria-hidden /> <b>{t('tax.name')}</b> <span className="fw-fin-hint">{t(look.taxOffice === 'practice' ? 'tax.practice' : 'tax.file')}</span></>} />
      ) : null}
      {(look.taxOffice === 'linked' || look.taxOffice === 'practice') && (look.depositsUnsent ?? []).length > 0 && <p className="fw-fin-hint">{t(goesToTaxOffice(look, before) ? 'tax.deposits' : 'tax.depositsWait', { numbers: look.depositsUnsent!.join(', '), count: look.depositsUnsent!.length })}</p>}
      {(look.taxOffice === 'linked' || look.taxOffice === 'practice') && (look.depositsRefused ?? []).length > 0 && <p className="fw-fin-hint">{t('tax.depositsRefused', { numbers: look.depositsRefused!.join(', ') })}</p>}
    </div>
  )
}
