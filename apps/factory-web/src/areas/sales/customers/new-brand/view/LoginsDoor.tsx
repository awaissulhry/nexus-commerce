'use client'

import Link from 'next/link'
import { KeyRound, Plus } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { NS } from '../model'
import '../new-brand.css'

/**
 * The door to the customers' logins from a page of the office's own set-up (All settings, Users): one row, in words. "New brand…" opens
 * the one window on Customers; "See the logins" the one list of them (absent: not for this reader). Fetches nothing.
 */
export function LoginsDoor({ prefix, mayMake, maySee }: { readonly prefix: string; readonly mayMake: boolean; readonly maySee: boolean }) {
  if (!mayMake && !maySee) return null
  return (
    <WithMessages namespaces={[NS]}>
      <Door prefix={prefix} mayMake={mayMake} maySee={maySee} />
    </WithMessages>
  )
}

function Door({ prefix, mayMake, maySee }: { readonly prefix: string; readonly mayMake: boolean; readonly maySee: boolean }) {
  const t = useT(NS)
  return (
    <div className="fw-nb-door">
      <span className="fw-nb-door-icon" aria-hidden>
        <KeyRound size={18} />
      </span>
      <span className="fw-nb-login-words">
        <b>{t('door.title')}</b>
        <span>{t('door.body')}</span>
      </span>
      <span className="fw-nb-door-acts">
        {maySee && (
          <Button size="sm" asChild>
            <Link href={`${prefix}/sales/customers?tab=logins`}>{t('door.see')}</Link>
          </Button>
        )}
        {mayMake && (
          <Button size="sm" variant="primary" asChild>
            <Link href={`${prefix}/sales/customers?new=1`}>
              <Plus size={13} aria-hidden /> {t('action')}
            </Link>
          </Button>
        )}
      </span>
    </div>
  )
}
