'use client'

import type { ReactElement } from 'react'
import { Check, Plus } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Input, Select, Skeleton } from '@nexus/ui/primitives'
import { useT } from '../../../../lib/i18n/provider'
import { WindowShell } from '../../../../lib/window-shell/view/WindowShell'
import type { StepUpModel } from '../../../admin/shared/model'
import { FreshCode } from '../../../admin/security/step-up/view/FreshCode'
import { STRUCTURE_NS } from '../model'
import '../structure.css'

/**
 * owr-s3-fin3 (finish audit row 8; prototype org.js:259 `rnew`) — "A new role", the design's window over the person's profile: "Your own
 * word for a job."; The name of the role (40); Its rights in the software are like (the ready-made office roles a person may copy: Admin's
 * own list); What this role does (not needed, 140); "A role is a word. What a person may open and change comes from the role it is like.";
 * Cancel · Make the role (check). Admin's fresh code is asked over it (a new role always asks one). Draws its model; fetches nothing.
 */
export interface NewRoleWindowModel {
  /** The roles it may be like (key, name); null: being read. */
  readonly templates: readonly { readonly key: string; readonly name: string }[] | null
  /** The list could not be read (a key of `admin`). */
  readonly readProblem: string | null
  readonly name: string
  readonly like: string | null
  readonly does: string
  /** What stops Make the role (`factory-structure`; `admin: true`: a key of `admin`, the Admin command's own refusal). */
  readonly said: { readonly key: string; readonly admin?: boolean } | null
  readonly busy: boolean
}

export interface NewRoleWindowActions {
  readonly onName: (name: string) => void
  readonly onLike: (key: string) => void
  readonly onDoes: (does: string) => void
  readonly onMake: () => void
  readonly onClose: () => void
  readonly onStepUpSubmit?: (code: string) => void
  readonly onStepUpClose?: () => void
}

export function NewRoleWindow({ model, actions, stepUp }: { model: NewRoleWindowModel | null; actions: NewRoleWindowActions; stepUp?: StepUpModel }): ReactElement | null {
  const t = useT(STRUCTURE_NS)
  const ta = useT('admin')
  if (!model) return null
  const problem = model.said ? (model.said.admin ? ta(model.said.key) : t(model.said.key)) : model.readProblem ? ta(model.readProblem) : null
  return (
    <>
      <WindowShell
        icon={Plus}
        tone="blue"
        open
        onClose={actions.onClose}
        title={t('role.new.title')}
        subtitle={t('role.new.sub')}
        act={{ words: t('role.new.make'), onAct: actions.onMake, held: model.templates === null ? t('role.new.reading') : null, busy: model.busy, icon: <Check size={14} aria-hidden /> }}
      >
        {problem ? <Banner tone="danger" title={problem} /> : null}
        <label className="fw-fs-field">
          <span className="fw-fs-label">{t('role.new.name')}</span>
          <Input size="sm" value={model.name} maxLength={40} placeholder={t('role.new.namePlaceholder')} aria-label={t('role.new.name')} onChange={(event) => actions.onName(event.target.value)} />
        </label>
        <label className="fw-fs-field">
          <span className="fw-fs-label">{t('role.new.like')}</span>
          {model.templates === null ? (
            <Skeleton height={32} />
          ) : (
            <Select size="sm" className="fw-fs-sel" value={model.like ?? ''} aria-label={t('role.new.likeLabel')} onChange={(event) => actions.onLike(event.target.value)}>
              {model.templates.map((template) => (
                <option key={template.key} value={template.key}>
                  {template.name}
                </option>
              ))}
            </Select>
          )}
        </label>
        <label className="fw-fs-field">
          <span className="fw-fs-label">{t('role.new.does')}</span>
          <Input size="sm" value={model.does} maxLength={140} placeholder={t('role.new.doesPlaceholder')} aria-label={t('role.new.doesLabel')} onChange={(event) => actions.onDoes(event.target.value)} />
        </label>
        <p className="fw-fs-quiet">{t('role.new.note')}</p>
      </WindowShell>
      <FreshCode model={stepUp} onSubmit={actions.onStepUpSubmit} onClose={actions.onStepUpClose} />
    </>
  )
}
