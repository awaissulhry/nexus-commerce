'use client'

import { MapPin } from 'lucide-react'
import type { AddressShown } from '@nexus/factory-domain/parties/address-approval'
import { useFlowWords } from '../../record/flow-words'
import './new-addresses.css'

/**
 * The delivery addresses a customer added, right above the button whose yes is the yes to them too: in full, always on the screen (the window's
 * foot, never its scrolling body). `asked`: a press came before one of them was read, or it changed since: it says so, and nothing went.
 */
export function NewAddresses({ addresses, asked = false }: { readonly addresses: readonly AddressShown[]; readonly asked?: boolean }) {
  const f = useFlowWords()
  return (
    <div className="fw-new-address" role="status">
      {addresses.map((address) => (
        <p key={address.id}>
          <MapPin size={15} aria-hidden />
          <span>
            {f('cf.newAddress.title')}: <b>{address.words}</b>
          </span>
        </p>
      ))}
      <p className="fw-new-address-yes">{f(asked ? 'cf.newAddress.readFirst' : 'cf.newAddress.words', { count: addresses.length })}</p>
    </div>
  )
}
