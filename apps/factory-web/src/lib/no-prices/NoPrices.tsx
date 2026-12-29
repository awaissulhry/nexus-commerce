'use client'

import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { WithMessages } from '../../record-panels/i18n'
import { useT } from '../i18n/provider'
import { letHref, type NoPrices, type NoPricesPerson, ONE_PRESS, type Reader } from './model'
import './no-prices.css'

export interface NoPricesStopProps {
  readonly person: NoPricesPerson
  readonly noPrices: NoPrices
  /** Who else can have the paper: each one press. None given: this window has no other person to offer (a copy that was typed). */
  readonly others?: readonly Reader[] | undefined
  readonly onPick?: ((id: string) => void) | undefined
}

/** Said before the press: this person sees no prices, who else can have the paper, and where their login gets another role. */
export function NoPricesStop(props: NoPricesStopProps) {
  return (
    <WithMessages namespaces={['no-prices']}>
      <Stop {...props} />
    </WithMessages>
  )
}

function Stop({ person, noPrices, others, onPick }: NoPricesStopProps) {
  const t = useT('no-prices')
  const href = letHref(noPrices, person)
  return (
    <Banner tone="warning" title={t('stop', { name: person.name })}>
      <div className="fw-nop-ways">
        {others && <span>{t(others.length > 0 ? 'choose' : 'nobodyElse')}</span>}
        {(others ?? []).slice(0, ONE_PRESS).map((other) => (
          <Button key={other.id} size="sm" onClick={() => onPick?.(other.id)}>
            {other.name}
          </Button>
        ))}
        {href && (
          <a className="fw-nop-let" href={href}>
            {t('let', { name: person.name })}
          </a>
        )}
      </div>
    </Banner>
  )
}

/** The words of a person in a list who sees no prices. */
export function NoPricesOption({ name }: { readonly name: string }) {
  return useT('no-prices')('option', { name })
}
