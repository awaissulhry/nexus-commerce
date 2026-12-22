'use client'

import { Ban } from 'lucide-react'
import { Banner, Field } from '@nexus/ui/components'
import { FilterChip } from '@nexus/ui/primitives'
import { SET_ASIDE_REASONS, type SetAsideReason } from '@nexus/factory-domain/planning/decisions'
import { Textarea } from '../../../../lib/i18n/ds-parts'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import { useBuyingWords } from '../words'
import '../buying-now.css'

export interface NoState {
  /** Something a person asked for, or something the plan sees. */
  readonly target: { readonly kind: 'ASKED' | 'PLAN'; readonly id: string; readonly version: number; readonly name: string; readonly asker: string }
  readonly reason: SetAsideReason | null
  readonly words: string
  readonly busy: boolean
  readonly failed: boolean
}

/**
 * "No…": a thing somebody asked for is not bought (that person hears it, with the words), or a thing the plan sees is set aside with why
 * (it stands under "Not now" and is put back with one press). View only.
 */
export function NoWindow({ model, onReason, onWords, onSend, onClose }: { readonly model: NoState; readonly onReason: (reason: SetAsideReason) => void; readonly onWords: (words: string) => void; readonly onSend: () => void; readonly onClose: () => void }) {
  const t = useBuyingWords()
  const asked = model.target.kind === 'ASKED'
  const held = asked ? (model.words.trim() === '' ? t('noWindow.heldWords') : null) : model.reason === null ? t('noWindow.heldReason') : model.reason === 'OTHER' && model.words.trim() === '' ? t('noWindow.heldWords') : null
  return (
    <WindowShell open onClose={onClose} width={520} icon={Ban} tone="slate" title={t(asked ? 'noWindow.titleAsked' : 'noWindow.titlePlan')} subtitle={model.target.name} act={{ words: t(asked ? 'noWindow.sendAsked' : 'noWindow.sendPlan'), onAct: onSend, held, busy: model.busy }}>
      <div className="fw-bn-stack">
        {model.failed ? <Banner tone="danger" title={t('window.problem.changed')} /> : null}
        {asked ? null : (
          <div className="fw-bn-chips" role="group" aria-label={t('noWindow.why')}>
            {SET_ASIDE_REASONS.map((reason) => (
              <FilterChip key={reason} size="md" pressed={model.reason === reason} onClick={() => onReason(reason)}>
                {t(`noWindow.reason.${reason}`)}
              </FilterChip>
            ))}
          </div>
        )}
        <Field label={t(asked ? 'noWindow.wordsAsked' : 'noWindow.wordsPlan')}>
          <Textarea rows={3} maxLength={500} value={model.words} onChange={(event) => onWords(event.target.value)} />
        </Field>
        <p className="fw-bn-hint">{asked ? t('noWindow.final', { name: model.target.asker }) : t('noWindow.back')}</p>
      </div>
    </WindowShell>
  )
}
