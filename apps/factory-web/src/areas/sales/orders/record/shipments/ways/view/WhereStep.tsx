'use client'

import type { ReactElement } from 'react'
import { MapPin, Plus } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Button } from '@nexus/ui/primitives'
import { useDsLabels } from '../../../../../../../lib/i18n/ds-labels'
import { useT } from '../../../../../../../lib/i18n/provider'
import { PartReading } from '../../../../../../../lib/record-sections/Kit'
import type { WhereModel } from '../where'
import '../../legs/legs.css'

export interface WhereActions {
  /** It goes to this address of the customer. */
  readonly onWhere?: (addressId: string) => void
  readonly onAddWhere?: () => void
  /** The addresses did not come: read them again. */
  readonly onAgainWhere?: () => void
}

/** "Where does it go?": the customer's addresses, or a new one. What is chosen stays with the order. */
export function WhereStep({ where, busy, actions }: { readonly where: WhereModel; readonly busy: boolean; readonly actions: WhereActions }): ReactElement {
  const t = useT('ship-ways')
  const ds = useDsLabels()
  if (where.failed === 'NO_RIGHT') return <Banner tone="warning" title={t('ways.where.ask')}>{t('ways.where.askWho')}</Banner>
  if (where.failed === 'LOST') return <Banner tone="danger" title={t('ways.where.lost')} action={<Button size="sm" onClick={actions.onAgainWhere}>{t('ways.where.again')}</Button>} />
  if (where.choices === null) return <PartReading rows={1} height={64} />
  const none = where.choices.length === 0
  return (
    <div className="fw-ways-where">
      <h3 className="fw-ways-ot">{t('ways.where.title')}</h3>
      <p className="fw-ways-os">{t(none ? 'ways.where.none' : 'ways.where.pick')}</p>
      {none ? null : (
        <div className="fw-ways-tiles" role="group" aria-label={t('ways.where.title')}>
          {where.choices.map((choice) => (
            <SelectableCard
              key={choice.id}
              className="fw-ways-tile"
              labels={ds.selectableCard}
              selected={false}
              heldReason={busy ? t('ways.held.busy') : null}
              onSelect={() => actions.onWhere?.(choice.id)}
              title={
                <span className="fw-ways-tt">
                  <span className="fw-ways-wi is-emerald">
                    <MapPin size={20} aria-hidden />
                  </span>
                  <span>{choice.name ?? choice.line}</span>
                </span>
              }
            >
              {choice.name ? choice.line : null}
            </SelectableCard>
          ))}
        </div>
      )}
      <span>
        <Button size="sm" variant={none ? 'primary' : undefined} heldReason={busy ? t('ways.held.busy') : where.mayAdd ? null : t('ways.where.askWho')} onClick={() => actions.onAddWhere?.()}>
          <Plus size={14} aria-hidden /> {t(none ? 'ways.where.write' : 'ways.where.other')}
        </Button>
      </span>
    </div>
  )
}
