'use client'

import { useId, useMemo, useState, type ReactElement } from 'react'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { Field } from '@nexus/ui/components'
import { WithMessages } from '../../../record-panels/i18n'
import { Modal } from '../../i18n/ds-parts'
import { useLocale, useT } from '../../i18n/provider'
import { countryOptions } from '../../countries'
import type { LineShipTo } from '../../order-draft/schema'
import { LINES_GRID_NS } from '../model'
import '../lines-grid.css' // this window opens also where the table is not here yet

const PART_MAX = 200
const PARTS = ['name', 'line1', 'postalCode', 'city', 'country'] as const
type Part = (typeof PARTS)[number]
type Typed = Readonly<Record<Part, string>>

/** Which part is still missing (the name may stay empty: the street then names the address). */
export const missingPartOf = (typed: Typed): Part | null => PARTS.find((part) => part !== 'name' && typed[part].trim() === '') ?? null

/** What was typed as the line's own address. */
export const lineAddressOf = (typed: Typed): LineShipTo => ({ ...(typed.name.trim() ? { name: typed.name.trim() } : {}), line1: typed.line1.trim(), postalCode: typed.postalCode.trim(), city: typed.city.trim(), country: typed.country })

/**
 * Session 2 PR 2 (N8; design 5 "Deliver this line to…") — New address… in the Deliver-to list: an address for this ONE line. It is never
 * added to the customer's address book; the factory packs the line apart.
 */
/** Another window than one line's: its title, what it is for, and its button. */
export interface DeliverFor {
  readonly title: string
  readonly only: string
  readonly use: string
}
interface DeliverWindowProps {
  readonly start: string
  readonly purpose?: DeliverFor
  readonly onCancel: () => void
  readonly onUse: (address: LineShipTo) => void
}

/** It brings its own words: a page without a lines grid opens it too. */
export function DeliverWindow(props: DeliverWindowProps): ReactElement {
  return (
    <WithMessages namespaces={[LINES_GRID_NS]}>
      <Deliver {...props} />
    </WithMessages>
  )
}

function Deliver({ start, purpose, onCancel, onUse }: DeliverWindowProps): ReactElement {
  const t = useT(LINES_GRID_NS)
  const locale = useLocale()
  const countries = useMemo(() => countryOptions(locale), [locale])
  const [typed, setTyped] = useState<Typed>({ name: start.slice(0, PART_MAX), line1: '', postalCode: '', city: '', country: 'IT' })
  const [tried, setTried] = useState(false)
  const missing = missingPartOf(typed)
  const id = useId()
  const use = () => {
    setTried(true)
    if (missing === null) onUse(lineAddressOf(typed))
  }
  const field = (part: Exclude<Part, 'country'>, autoComplete: string, first = false) => (
    <Field label={t(`deliver.${part}`)} htmlFor={`${id}-${part}`} {...(tried && missing === part ? { error: t('deliver.missing') } : {})}>
      <Input id={`${id}-${part}`} value={typed[part]} maxLength={PART_MAX} autoComplete={autoComplete} {...(first ? { 'data-autofocus': true } : {})} onChange={(event) => setTyped((now) => ({ ...now, [part]: event.target.value }))} />
    </Field>
  )
  return (
    <Modal
      open
      onClose={onCancel}
      title={purpose?.title ?? t('deliver.title')}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            {t('deliver.cancel')}
          </Button>
          <Button variant="primary" onClick={use}>
            {purpose?.use ?? t('deliver.use')}
          </Button>
        </>
      }
    >
      <form
        className="fw-lg-deliver"
        onSubmit={(event) => {
          event.preventDefault()
          use()
        }}
      >
        {field('name', 'off', true)}
        {field('line1', 'address-line1')}
        <div className="fw-lg-deliverrow">
          {field('postalCode', 'postal-code')}
          {field('city', 'address-level2')}
          <Field label={t('deliver.country')} htmlFor={`${id}-country`}>
            <Select id={`${id}-country`} value={typed.country} onChange={(event) => setTyped((now) => ({ ...now, country: event.target.value }))}>
              {countries.map((country) => (
                <option key={country.value} value={country.value}>
                  {country.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <p className="fw-lg-quiet">{purpose?.only ?? t('deliver.only')}</p>
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  )
}
