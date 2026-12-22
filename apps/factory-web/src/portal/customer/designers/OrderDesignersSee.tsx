'use client'

import { useState } from 'react'
import type { DesignerShareWhat } from '@nexus/factory-domain/brand-privacy/rules'
import { WithMessages } from '../../../record-panels/i18n'
import { fetchColleagues } from '../../shared/account/api'
import { usePortalFrame } from '../../shell/frame'
import { fetchFactoryPeople } from '../people/api'
import type { SharedOrderRef } from './api'
import { designerNamesOf, DESIGNERS_NS, heldOf, mayShareOnOrder, NO_NAMES, planHeldOf, planOf, saidOf, seenItemsOf, tickedOf, type DesignerNames, type SeenItem } from './model'
import { useDesignerShares } from './use-designer-shares'
import { DesignersSeeFact } from './view/DesignersSeeFact'
import { ShareOnOrderWindow } from './view/ShareOnOrderWindow'

/**
 * N22 (session 6) — the order fact "Designers see" as a page mounts it: reads the shares of this order and draws the fact and, for the
 * brand's Admin, the window "Share with designers on this order". The page mounts it for a person who sees private details
 * (`portal.privateDetails.view`); a read that is not offered or failed draws nothing. The designers' names are read when the window opens;
 * until they are there (or without them) the window says the general words.
 */
export interface OrderDesignersSeeProps {
  readonly order: SharedOrderRef
  /** "Your order 2" and the brand's own reference: the window's second line. */
  readonly name: string
  readonly customerRef: string | null
  /** The brand's customer this order is for, when the book says it. */
  readonly customer: string | null
  readonly offline: boolean
}

export function OrderDesignersSee(props: OrderDesignersSeeProps) {
  return (
    <WithMessages namespaces={[DESIGNERS_NS]}>
      <Live key={`${props.order.recordType}:${props.order.recordId}`} {...props} />
    </WithMessages>
  )
}

function Live({ order, name, customerRef, customer, offline }: OrderDesignersSeeProps) {
  const { api, me } = usePortalFrame()
  const { shares, saving, failed, run, clearFailed } = useDesignerShares({ api, order, enabled: true })
  const [ticked, setTicked] = useState<readonly DesignerShareWhat[] | null>(null)
  const [names, setNames] = useState<DesignerNames>(NO_NAMES)
  const [said, setSaid] = useState<string | null>(null)
  if (!shares) return null

  const facts = { mayManage: shares.mayManage, preview: me.preview, offline, saving }
  const open = () => {
    clearFailed()
    setSaid(null)
    setTicked(tickedOf(shares))
    if (names !== NO_NAMES) return
    Promise.all([fetchColleagues(api), fetchFactoryPeople(api)]).then(
      ([ours, theirs]) =>
        setNames(
          designerNamesOf(
            ours.people.map((person) => ({ name: person.displayName, roleKey: person.roleKey, status: person.status })),
            theirs.people.map((person) => ({ name: person.name, role: person.role.en })),
          ),
        ),
      () => undefined, // the general words stay
    )
  }
  const save = async () => {
    if (!ticked) return
    const plan = planOf(shares, ticked)
    if (await run(plan)) {
      setTicked(null)
      setSaid(saidOf(plan))
    }
  }
  const stop = async (item: SeenItem) => {
    setSaid(null)
    if (await run({ share: [], stop: item.open })) setSaid('said.stopped')
  }

  return (
    <>
      <DesignersSeeFact
        model={{ items: seenItemsOf(shares), mayManage: shares.mayManage, more: mayShareOnOrder(shares), held: heldOf(facts), failed: ticked ? null : failed, said }}
        actions={{ onShare: open, onStop: (item) => void stop(item) }}
      />
      <ShareOnOrderWindow
        model={
          ticked
            ? {
                order: { name, customerRef },
                names,
                customer,
                always: shares.always.map((share) => share.what),
                ticked,
                shared: tickedOf(shares).length > 0,
                held: planHeldOf(facts, shares, ticked),
                saving,
                failed,
              }
            : null
        }
        actions={{
          onTick: (what, next) => setTicked((now) => (now ? (next ? [...now.filter((one) => one !== what), what] : now.filter((one) => one !== what)) : now)),
          onSave: () => void save(),
          onClose: () => {
            setTicked(null)
            clearFailed()
          },
        }}
      />
    </>
  )
}
