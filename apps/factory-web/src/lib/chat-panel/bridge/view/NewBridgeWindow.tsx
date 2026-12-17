'use client'

import type { ReactElement, ReactNode } from 'react'
import { Factory, MessageSquare, Package, Plus, Shield, Users } from 'lucide-react'
import { Banner, Field, Menu } from '@nexus/ui/components'
import { Button, Input, Select, TokenChip } from '@nexus/ui/primitives'
import { useT } from '../../../i18n/provider'
import { WithMessages } from '../../../../record-panels/i18n'
import { WindowShell } from '../../../window-shell/view/WindowShell'
import type { CustomerOption } from '../../groups/model'
import { GROUP_NAME_MAX } from '../../groups/model'
import type { Face } from '../../model'
import { FaceTile } from '../../profile/view/FaceTile'
import { CHAT_BRIDGE_NS, type BridgeStart, type FloorPick, type PickedFloor } from '../model'
import { AddFloorPerson, FloorPeopleRows } from './FloorPeople'
import '../bridge.css'

/**
 * Session 5 of the Owner round 2026-12-17 (N23; picture office-bridge-new, 760 wide) — the window "Chat with the floor": what the chat is
 * about (this order · all orders of the customer; opened from the chat panel the customer is picked first), its name, the customer's
 * people, the office's, the floor people with the name the customer reads for each, the note, Cancel · Open the chat. Draws its model.
 */

export interface NewBridgeModel {
  readonly start: BridgeStart
  /** Opened without a customer: the customers to pick from; null while read; 'failed'. */
  readonly customers: readonly CustomerOption[] | null | 'failed'
  readonly party: { readonly id: string; readonly name: string } | null
  readonly about: 'order' | 'all'
  readonly name: string
  /** The people of the customer and the office the window can add (the reader is in it anyway); null while read; 'failed'. */
  readonly pick: readonly Face[] | null | 'failed'
  readonly picks: readonly string[]
  /** The reader's own name ("Sam Sales"); null: "You". */
  readonly me: string | null
  readonly floorPick: readonly FloorPick[] | null | 'failed'
  readonly floor: readonly PickedFloor[]
  readonly held: string | null
  readonly busy: boolean
  readonly refusal: string | null
}

export interface NewBridgeActions {
  readonly onClose: () => void
  readonly onCustomer?: (partyId: string) => void
  readonly onAbout?: (about: 'order' | 'all') => void
  readonly onName?: (name: string) => void
  readonly onPerson?: (userId: string) => void
  readonly onFloorAdd?: (person: FloorPick) => void
  readonly onFloorShown?: (workerId: string, shownName: string) => void
  readonly onFloorOut?: (workerId: string) => void
  readonly onOpen?: () => void
}

export function NewBridgeWindow({ model, actions }: { readonly model: NewBridgeModel; readonly actions: NewBridgeActions }): ReactElement {
  return (
    <WithMessages namespaces={[CHAT_BRIDGE_NS]}>
      <Window model={model} actions={actions} />
    </WithMessages>
  )
}

/** A part of the window: its words over its content, as a group for a screen reader. */
function Part({ words, children }: { readonly words: string; readonly children: ReactNode }): ReactElement {
  return (
    <div className="fw-cpb-part" role="group" aria-label={words}>
      <span className="fw-cpb-label" aria-hidden="true">
        {words}
      </span>
      {children}
    </div>
  )
}

function Window({ model, actions }: { readonly model: NewBridgeModel; readonly actions: NewBridgeActions }): ReactElement {
  const t = useT(CHAT_BRIDGE_NS)
  const { start, party } = model
  const people = Array.isArray(model.pick) ? model.pick : []
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      title={t('new.title')}
      icon={Factory}
      tone="purple"
      width={760}
      size="lg"
      act={{ words: t('new.open'), icon: <MessageSquare size={15} aria-hidden />, held: model.held ? t(model.held) : null, busy: model.busy, onAct: () => actions.onOpen?.() }}
    >
      <div className="fw-cpb-win">
        {start.party === null ? (
          model.customers === null ? (
            <p className="fw-cpb-quiet" role="status">
              {t('new.readingCustomers')}
            </p>
          ) : model.customers === 'failed' ? (
            <p className="fw-cpb-quiet is-bad" role="alert">
              {t('new.customersFailed')}
            </p>
          ) : (
            <Field label={t('new.customer')}>
              <Select value={party?.id ?? ''} onChange={(event) => actions.onCustomer?.(event.currentTarget.value)}>
                {model.customers.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}
                  </option>
                ))}
              </Select>
            </Field>
          )
        ) : null}

        {start.order && party ? (
          <Part words={t('new.about')}>
            <div className="fw-cpb-about">
              <Button aria-pressed={model.about === 'order'} onClick={() => actions.onAbout?.('order')}>
                <Package size={16} aria-hidden /> {t('new.thisOrder', { number: start.order.number })}
              </Button>
              <Button aria-pressed={model.about === 'all'} onClick={() => actions.onAbout?.('all')}>
                <Users size={16} aria-hidden /> {t('new.allOrders', { customer: party.name })}
              </Button>
            </div>
          </Part>
        ) : null}

        <Field label={t('new.name')}>
          <Input value={model.name} maxLength={GROUP_NAME_MAX} onChange={(event) => actions.onName?.(event.currentTarget.value)} />
        </Field>

        {party ? (
          <>
            <Part words={t('new.customerPeople', { customer: party.name })}>
              <PeoplePick side="CUSTOMER" model={model} people={people} actions={actions} />
            </Part>
            <Part words={t('new.office')}>
              <PeoplePick side="FACTORY" model={model} people={people} actions={actions} />
            </Part>
            <Part words={t('new.floor')}>
              <FloorPeopleRows floor={model.floor} onShown={(workerId, shownName) => actions.onFloorShown?.(workerId, shownName)} onOut={(workerId) => actions.onFloorOut?.(workerId)} />
              <AddFloorPerson pick={model.floorPick} inside={model.floor} onAdd={(person) => actions.onFloorAdd?.(person)} />
            </Part>
          </>
        ) : null}

        <Banner tone="info" icon={<Shield size={16} aria-hidden />}>
          {t('new.note')}
        </Banner>
        {model.refusal ? <Banner tone="danger">{t(model.refusal)}</Banner> : null}
      </div>
    </WindowShell>
  )
}

/** One side's people: the picked ones as chips with ×, "+ Add" with the rest; the office's side starts with the reader (no ×). */
function PeoplePick({ side, model, people, actions }: { readonly side: 'CUSTOMER' | 'FACTORY'; readonly model: NewBridgeModel; readonly people: readonly Face[]; readonly actions: NewBridgeActions }): ReactElement {
  const t = useT(CHAT_BRIDGE_NS)
  const mine = people.filter((face) => face.side === side && !face.you && !face.hidden && face.userId !== null)
  const picked = mine.filter((face) => model.picks.includes(face.userId as string))
  const rest = mine.filter((face) => !model.picks.includes(face.userId as string))
  const you = people.find((face) => face.you)
  return (
    <div className="fw-cpb-chips">
      {side === 'FACTORY' ? (
        <TokenChip className="fw-cpb-person">
          <FaceTile face={you ?? { userId: 'you', you: true, hidden: false, letters: lettersOf(model.me ?? t('new.you')) }} px={26} />
          <span>{model.me ? t('inside.you', { name: model.me }) : t('new.you')}</span>
        </TokenChip>
      ) : null}
      {picked.map((face) => (
        <TokenChip key={face.key} className="fw-cpb-person" onRemove={() => actions.onPerson?.(face.userId as string)} removeLabel={t('new.out', { name: face.name ?? '' })}>
          <FaceTile face={face} px={26} />
          <span>{face.name}</span>
        </TokenChip>
      ))}
      {model.pick === null ? (
        <span className="fw-cpb-quiet" role="status">
          {t('new.readingPeople')}
        </span>
      ) : model.pick === 'failed' ? (
        <span className="fw-cpb-quiet is-bad" role="alert">
          {t('new.peopleFailed')}
        </span>
      ) : rest.length > 0 ? (
        <Menu
          className="fw-cpb-add"
          items={rest.map((face) => ({ id: face.key, label: face.name ?? '', onSelect: () => actions.onPerson?.(face.userId as string) }))}
          triggerProps={{ className: 'nds-btn quiet', 'aria-label': t(side === 'CUSTOMER' ? 'new.addCustomer' : 'new.addOffice') }}
          label={
            <>
              <Plus size={15} aria-hidden /> {t('new.add')}
            </>
          }
        />
      ) : side === 'CUSTOMER' && mine.length === 0 ? (
        <span className="fw-cpb-quiet">{t('new.noCustomerPeople')}</span>
      ) : null}
    </div>
  )
}

const lettersOf = (name: string): string =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0] ?? '')
    .join('')
