'use client'

import { PackageCheck } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { Button, Input, Select, Skeleton } from '@nexus/ui/primitives'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { AlwaysState } from '../always/use-always'
import { useBuyingWords } from '../words'
import { useDoubt } from '../../../../lib/use-doubt'
import '../buying-now.css'

export interface AlwaysActions {
  readonly onAlways: (text: string) => void
  readonly onUpTo: (text: string) => void
  readonly onColour: (id: string | null) => void
  readonly onSave: () => void
  readonly onNone: () => void
  readonly onClose: () => void
}

/** "How many do you always want?" of one material: the number, up to how many, and for which colour. View only. */
export function AlwaysWindow({ model, problem, actions }: { readonly model: AlwaysState; readonly problem: 'NUMBER' | 'UP_TO' | null; readonly actions: AlwaysActions }) {
  const t = useBuyingWords()
  const doubt = useDoubt()
  const { numbers } = model
  const unit = numbers ? t(`uom.${numbers.item.baseUom}`) : ''
  const had = numbers?.numbers.some((entry) => (entry.colour?.id ?? null) === model.itemColourId && entry.always !== null) ?? false
  const held = !numbers ? t('window.reading') : problem === 'NUMBER' ? t('alwaysWindow.heldNumber') : problem === 'UP_TO' ? t('alwaysWindow.heldUpTo') : null
  return (
    <WindowShell
      open
      onClose={actions.onClose}
      width={520}
      icon={PackageCheck}
      tone="emerald"
      title={t('alwaysWindow.title')}
      subtitle={numbers ? `${numbers.item.name} · ${numbers.site.name}` : undefined}
      act={numbers?.may ? { words: t('alwaysWindow.save'), onAct: actions.onSave, held, busy: model.busy } : null}
      more={
        numbers?.may && had ? (
          <Button variant="quiet" heldReason={model.busy ? t('window.busy') : null} onClick={actions.onNone}>
            {t('alwaysWindow.none')}
          </Button>
        ) : undefined
      }
    >
      <div className="fw-bn-stack">
        {model.failed ? <Banner tone="danger" title={t(model.failed === 'read' ? 'window.readFailed' : 'alwaysWindow.failed')} /> : null}
        {!numbers ? (
          model.failed ? null : <Skeleton height={64} />
        ) : (
          <>
            {numbers.item.colours.length > 0 ? (
              <Field label={t('alwaysWindow.colour')}>
                <Select value={model.itemColourId ?? ''} onChange={(event) => actions.onColour(event.target.value || null)}>
                  <option value="">{t('alwaysWindow.everyColour')}</option>
                  {numbers.item.colours.map((colour) => (
                    <option key={colour.id} value={colour.id}>
                      {colour.name}
                    </option>
                  ))}
                </Select>
              </Field>
            ) : null}
            <div className="fw-bn-two">
              <Field label={t('alwaysWindow.always')} error={doubt(model.always)}>
                <Input inputMode="decimal" suffix={unit} readOnly={!numbers.may} value={model.always} onChange={(event) => actions.onAlways(event.target.value)} />
              </Field>
              {model.byLots ? null : (
                <Field label={t('alwaysWindow.upTo')} error={doubt(model.upTo)}>
                  <Input inputMode="decimal" suffix={unit} readOnly={!numbers.may} value={model.upTo} onChange={(event) => actions.onUpTo(event.target.value)} />
                </Field>
              )}
            </div>
            <p className="fw-bn-hint">{t(numbers.may ? 'alwaysWindow.says' : 'alwaysWindow.onlyRead')}</p>
          </>
        )}
      </div>
    </WindowShell>
  )
}
