'use client'

import { PackageSearch } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Select } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { MaterialDetail, MaterialOption } from '../../../_shared/buying/api'
import type { AskedRequest } from '../../requests/ask/api'
import { typedQuantity } from '../model'
import { useBuyingWords } from '../words'
import { useDoubt } from '../../../../lib/use-doubt'
import '../buying-now.css'

export interface NameMaterialState {
  readonly row: AskedRequest
  readonly q: string
  readonly found: readonly MaterialOption[]
  readonly picked: MaterialDetail | null
  readonly colourId: string
  readonly quantity: string
  readonly uom: string
  readonly busy: boolean
  readonly failed: boolean
}

/** "Which material is it…": the thing somebody asked for in words gets its material, in one of its units. View only. */
export function NameMaterialWindow({ model, prefix, onFind, onPick, onChange, onSend, onClose }: { readonly model: NameMaterialState; readonly prefix: string; readonly onFind: (q: string) => void; readonly onPick: (material: MaterialOption) => void; readonly onChange: (next: Partial<Pick<NameMaterialState, 'colourId' | 'quantity' | 'uom' | 'picked'>>) => void; readonly onSend: () => void; readonly onClose: () => void }) {
  const t = useBuyingWords()
  const doubt = useDoubt()
  const { picked } = model
  const colours = picked?.colours.filter((colour) => colour.status === 'ACTIVE') ?? []
  const units = picked ? [...new Set([picked.units.purchase.uom, picked.units.base.uom, picked.units.consumption.uom])] : []
  const held = !picked ? t('words.pick') : colours.length > 1 && model.colourId === '' ? t('words.pickColour') : typedQuantity(model.quantity) === null ? (doubt(model.quantity) ?? t('window.held.quantity', { thing: picked.name })) : null
  return (
    <WindowShell open onClose={onClose} width={520} icon={PackageSearch} tone="violet" title={t('words.windowTitle')} subtitle={model.row.description ?? ''} act={{ words: t('words.save'), onAct: onSend, held, busy: model.busy }}>
      <div className="fw-bn-stack">
        {model.failed ? <Banner tone="danger" title={t('window.problem.changed')} /> : null}
        {picked ? (
          <>
            <div className="fw-bn-acts">
              <b>{picked.name}</b>
              <Button size="sm" variant="link" onClick={() => onChange({ picked: null })}>
                {t('words.another')}
              </Button>
            </div>
            {colours.length > 0 ? (
              <Field label={t('alwaysWindow.colour')}>
                <Select value={model.colourId} onChange={(event) => onChange({ colourId: event.target.value })}>
                  <option value="">{t('words.noColour')}</option>
                  {colours.map((colour) => (
                    <option key={colour.id} value={colour.id}>
                      {colour.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <div className="fw-bn-two">
              <Field label={t('col.howMany')} error={doubt(model.quantity)}>
                <Input inputMode="decimal" value={model.quantity} onChange={(event) => onChange({ quantity: event.target.value })} />
              </Field>
              <Field label={t('words.unit')}>
                <Select value={model.uom} onChange={(event) => onChange({ uom: event.target.value })}>
                  {units.map((unit) => (
                    <option key={unit} value={unit}>
                      {t(`uom.${unit}`)}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          </>
        ) : (
          <>
            <Field label={t('words.material')}>
              <Input type="search" autoFocus value={model.q} placeholder={t('window.typeThing')} onChange={(event) => onFind(event.target.value)} />
            </Field>
            <ul className="fw-bn-picks">
              {model.found.map((material) => (
                <li key={material.id}>
                  <Button block onClick={() => onPick(material)}>
                    {material.name} · {material.code}
                  </Button>
                </li>
              ))}
            </ul>
            <a className="fw-bn-link" href={`${prefix}/products/materials?new=1&name=${encodeURIComponent(model.row.description ?? model.q)}`} target="_blank" rel="noopener noreferrer">
              {t('words.make')}
            </a>
          </>
        )}
      </div>
    </WindowShell>
  )
}
