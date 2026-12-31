'use client'

import { useMemo } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import { ContactMenu } from '../../../../../lib/designer-contact/ContactMenu'
import { useContactsHere } from '../../../../../lib/designer-contact/use-party-contacts'
import { useWallWords } from '../../../../../lib/designer-contact/words'
import { formatDate } from '../../../../../lib/i18n/format'
import { useLocale } from '../../../../../lib/i18n/provider'
import type { DesignersHere } from '../view/people/FactoryPeopleCard'

/** The designers of this customer with the menu of their contact, for all its orders (the customer's page, "Factory people"); null: not for this reader; undefined: still read for the first time. */
export function useDesignersHere(api: ApiClient, partyId: string, enabled: boolean): DesignersHere | null | undefined {
  const t = useWallWords()
  const locale = useLocale()
  const { read, reading, port, again } = useContactsHere(api, useMemo(() => ({ partyId }), [partyId]), enabled)
  return useMemo(() => {
    if (!read) return reading ? undefined : null
    return {
      says: t('people.says', { customer: read.party.name }),
      people: read.designers.map((designer) => {
        const { all } = designer
        return {
          id: designer.user.id,
          name: designer.user.name,
          until: all && all.until === 'DAY' && all.untilDay ? t('people.until', { day: formatDate(`${all.untilDay}T12:00:00Z`, { locale }) }) : null,
          menu: <ContactMenu api={port} designer={designer.user} party={{ id: read.party.id, name: read.party.name }} order={null} step={designer.step} contact={designer} mayChange={read.mayChange} onChanged={again} />,
        }
      }),
    }
  }, [read, reading, port, again, t, locale])
}
