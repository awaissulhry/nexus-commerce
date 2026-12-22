'use client'

import type { PointerEvent as ReactPointerEvent } from 'react'
import { Banknote, FileText, ImageIcon, Minus, MoveVertical, PenLine } from 'lucide-react'
import { DEFAULT_COLOUR, EDGES, LETTERS, READY_LOOKS, readyDesign, type Edge, type Letters } from '@nexus/factory-domain/documents/look/design'
import { Select } from '@nexus/ui/primitives'
import { Field } from '@nexus/ui/components'
import { useT } from '../../../../../../lib/i18n/provider'
import { paperOnScreen, type PictureSrc } from '../../paper/on-screen'
import { PaperView } from '../../paper/view/PaperView'
import { PICTURE_ACCEPT } from '../../pictures'
import { ColourDots } from '../../view/ColourDots'
import { startAgain, toolHeld, TOOLS, usualPlace, type Tool } from '../model'
import type { DesignerActions, DesignerModel } from '../state'
import type { Pulled } from '../use-pull'

const ICONS: Readonly<Record<Tool, typeof FileText>> = { text: FileText, line: Minus, picture: ImageIcon, space: MoveVertical, pay: Banknote, signature: PenLine }

/** The left panel: what can be put on the paper (pulled to a place, or pressed: it comes to its usual one), and the whole paper. */
export function ToolPanel({ model, actions, pictureSrc, onPull, mayPictures }: { model: DesignerModel; actions?: DesignerActions; pictureSrc: PictureSrc; onPull: (event: ReactPointerEvent, what: Pulled, onPress?: () => void) => void; mayPictures: boolean }) {
  const t = useT('admin-looks')
  const { design, paper } = model
  if (model.read.status !== 'ready') return null
  const { basics } = model.read.page
  return (
    <div className="fw-lkd-form">
      <h2>{t('tools.title')}</h2>
      <div className="fw-lkd-tools">
        {TOOLS.map((tool) => {
          const Icon = ICONS[tool]
          const held = toolHeld(design, paper, tool)
          const press = () => !held && actions?.onTool?.(tool, usualPlace(design, paper, tool))
          return (
            <button key={tool} type="button" className="fw-lkd-tool" disabled={held !== null} title={held ? t(held) : undefined} onPointerDown={(event) => !held && onPull(event, { kind: 'tool', tool }, press)} onKeyDown={(event) => (event.key === 'Enter' || event.key === ' ') && (event.preventDefault(), press())}>
              <Icon size={17} aria-hidden />
              {t(`tool.${tool}`)}
            </button>
          )
        })}
      </div>
      {mayPictures && (
        <label className="nds-btn sm fw-lk-file">
          {model.busy === 'picture' ? t('every.logoBusy') : t('tools.picture')}
          <input
            type="file"
            accept={PICTURE_ACCEPT}
            disabled={model.busy !== null}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) actions?.onPicture?.(file, null)
            }}
          />
        </label>
      )}
      {model.pictureProblem && (
        <p className="fw-lk-error" role="alert">
          {t(model.pictureProblem)}
        </p>
      )}
      <h2>{t('whole.title')}</h2>
      <Field label={t('whole.letters')}>
        <Select size="sm" value={design.letters} onChange={(event) => actions?.onDesign?.({ ...design, letters: event.target.value as Letters })}>
          {LETTERS.map((letters) => (
            <option key={letters} value={letters}>
              {t(`letters.${letters}`)}
            </option>
          ))}
        </Select>
      </Field>
      <div>
        <span className="fw-lk-label">{t('whole.colour')}</span>
        <ColourDots value={design.colour ?? basics.colour ?? DEFAULT_COLOUR} label={t('whole.colour')} onPick={(colour) => actions?.onDesign?.({ ...design, colour: colour === basics.colour ? null : colour })} />
      </div>
      <Field label={t('whole.edge')}>
        <Select size="sm" value={design.edge} disabled={design.style === 'BEFORE'} onChange={(event) => actions?.onDesign?.({ ...design, edge: event.target.value as Edge })}>
          {EDGES.map((edge) => (
            <option key={edge} value={edge}>
              {t(`edge.${edge}`)}
            </option>
          ))}
        </Select>
      </Field>
      <h2>{t('again.title')}</h2>
      <div className="fw-lkd-minis">
        {READY_LOOKS.map((ready) => (
          <button key={ready} type="button" className="fw-lkd-mini" onClick={() => actions?.onDesign?.(startAgain(design, ready))}>
            <PaperView paper={paperOnScreen({ basics, design: { ...readyDesign(ready), colour: design.colour }, paper: 'INVOICE', language: model.language, document: null, today: model.today }).arranged} pictureSrc={pictureSrc} label={t('card.picture', { look: t(`look.${ready}`) })} />
            <span>{t(`look.${ready}`)}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
