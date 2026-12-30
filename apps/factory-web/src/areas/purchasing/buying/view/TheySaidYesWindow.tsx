'use client'

import { Check } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { SelectableCard } from '@nexus/ui/components/SelectableCard/index'
import { Input, Skeleton } from '@nexus/ui/primitives'
import { DateField, useDsWords } from '../../../../lib/i18n/ds-parts'
import { formatDate } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { dayAt } from '../../../_shared/buying/model'
import type { OrderedRow } from '../api'
import { badQuantity, typedQuantity, wrongQuantity } from '../model'
import { useBuyingWords } from '../words'
import { twoWaysPhrase } from '../../../../lib/typed-quantity'
import { Doubt } from '../../../../lib/doubt/Doubt'
import { Wrong } from './Wrong'
import '../buying-now.css'

export interface SaidLine {
  readonly id: string
  readonly name: string
  readonly uom: string
  readonly quantity: string
  readonly day: string
  /** As it was ordered, to see what is different. */
  readonly ordered: { readonly quantity: string; readonly day: string }
}
export interface TheySaidYesState {
  readonly row: OrderedRow
  readonly mode: 'ALL' | 'OTHER'
  readonly lines: readonly SaidLine[] | null
  readonly who: string
  readonly busy: boolean
  readonly failed: 'read' | 'write' | null
}

/** "They said yes…": everything as ordered in one press, or the lines where the number or the day is another. View only. */
export function TheySaidYesWindow({ model, onMode, onLine, onWho, onSend, onClose }: { readonly model: TheySaidYesState; readonly onMode: (mode: TheySaidYesState['mode']) => void; readonly onLine: (id: string, next: Partial<Pick<SaidLine, 'quantity' | 'day'>>) => void; readonly onWho: (who: string) => void; readonly onSend: () => void; readonly onClose: () => void }) {
  const { selectableCard } = useDsWords()
  const t = useBuyingWords()
  const locale = useLocale()
  const wrong = model.mode === 'OTHER' ? model.lines?.find((line) => typedQuantity(line.quantity) === null || wrongQuantity(line) !== null || line.day === '') : undefined
  const doubt = wrong ? twoWaysPhrase(wrong.quantity) : null
  const held = model.lines === null ? t('window.reading') : wrong ? (doubt ? t(doubt.key, doubt.params) : t(typedQuantity(wrong.quantity) === null ? 'window.held.quantity' : wrongQuantity(wrong) !== null ? 'window.held.whole' : 'yes.dayMissing', { thing: wrong.name })) : null
  return (
    <WindowShell open onClose={onClose} width={model.mode === 'OTHER' ? 760 : 520} icon={Check} tone="emerald" title={t('yes.title')} subtitle={`${model.row.supplier.name} · ${model.row.number}`} act={{ words: t('yes.write'), onAct: onSend, held, busy: model.busy }}>
      <div className="fw-bn-stack">
        {model.failed ? <Banner tone="danger" title={t(model.failed === 'read' ? 'window.readFailed' : 'window.problem.changed')} /> : null}
        <div className="fw-bn-two" role="radiogroup" aria-label={t('yes.title')}>
          <SelectableCard labels={selectableCard} role="radio" title={t('yes.all')} selected={model.mode === 'ALL'} onSelect={() => onMode('ALL')}>
            {model.row.comes ? formatDate(dayAt(model.row.comes.day), { locale }) : ''}
          </SelectableCard>
          <SelectableCard labels={selectableCard} role="radio" title={t('yes.other')} selected={model.mode === 'OTHER'} onSelect={() => onMode('OTHER')}>
            {t('yes.otherHint')}
          </SelectableCard>
        </div>
        {model.mode === 'OTHER' ? (
          model.lines === null ? (
            <Skeleton height={72} />
          ) : (
            <div className="fw-bn-box">
              <table className="fw-bn-table fw-bn-lines">
                <thead>
                  <tr>
                    <th scope="col">{t('col.what')}</th>
                    <th scope="col" className="fw-bn-num">
                      {t('col.howMany')}
                    </th>
                    <th scope="col">{t('yes.day')}</th>
                  </tr>
                </thead>
                <tbody>
                  {model.lines.map((line) => (
                    <tr key={line.id}>
                      <td>
                        <b>{line.name}</b>
                      </td>
                      <td className="fw-bn-num" data-label={t('col.howMany')}>
                        <Input size="sm" inputMode="decimal" suffix={t(`uom.${line.uom}`)} aria-label={t('window.howManyOf', { thing: line.name })} aria-invalid={badQuantity(line)} value={line.quantity} onChange={(event) => onLine(line.id, { quantity: event.target.value })} />
                        <Doubt text={line.quantity} />
                        <Wrong said={wrongQuantity(line)} />
                        {Number(typedQuantity(line.quantity)) !== Number(typedQuantity(line.ordered.quantity)) ? <span className="fw-bn-hint">{t('yes.ordered', { quantity: line.ordered.quantity })}</span> : null}
                      </td>
                      <td data-label={t('yes.day')}>
                        <DateField size="sm" ariaLabel={t('yes.dayOf', { thing: line.name })} clearable={false} value={line.day} onChange={(day) => onLine(line.id, { day })} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
        <Field label={t('yes.who')}>
          <Input value={model.who} maxLength={200} placeholder={t('yes.whoExample')} onChange={(event) => onWho(event.target.value)} />
        </Field>
        <p className="fw-bn-hint">{t('yes.later')}</p>
      </div>
    </WindowShell>
  )
}
