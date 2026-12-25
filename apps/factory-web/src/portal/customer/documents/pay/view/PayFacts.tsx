'use client'

import { Copy } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useDocumentWords } from '../../words'
import { ibanWords, type PayAccount } from '../desk'
import '../pay-desk.css'

/** Where a bank transfer goes: to whom, the account, its bank and what to write, each with its copy. */
export function PayFacts({ bank, reference, onCopy }: { readonly bank: PayAccount; readonly reference: string; readonly onCopy?: ((text: string) => void) | undefined }) {
  const { t } = useDocumentWords()
  const fact = (label: string, value: string, copy: string | null) => (
    <div key={label} className="fw-pdesk-fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
      {copy === null ? null : (
        <Button size="sm" aria-label={t('desk.copyOf', { what: label })} onClick={() => onCopy?.(copy)}>
          <Copy size={14} aria-hidden /> {t('desk.copy')}
        </Button>
      )}
    </div>
  )
  return (
    <dl className="fw-pdesk-facts">
      {fact(t('desk.to'), bank.accountHolder, bank.accountHolder)}
      {bank.iban ? fact('IBAN', ibanWords(bank.iban), bank.iban.replace(/\s+/g, '')) : bank.accountNumber ? fact(t('desk.account'), bank.accountNumber, bank.accountNumber) : null}
      {bank.bic ? fact('BIC', bank.bic, bank.bic) : null}
      {bank.bankName ? fact(t('desk.bank'), bank.bankName, null) : null}
      {reference ? fact(t('desk.write'), reference, reference) : null}
    </dl>
  )
}
