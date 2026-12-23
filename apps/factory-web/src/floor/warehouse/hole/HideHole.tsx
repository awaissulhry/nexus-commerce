'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { Camera, Check, CircleAlert, RotateCcw } from 'lucide-react'
import { FloorButton, useConfirmFeedback } from '@nexus/ui/floor'
import type { ApiClient } from '../../../lib/api/client'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { mediaName } from '../../basket/help/model'
import { useT } from '../../../lib/i18n/provider'
import { floorWrite, seg, type TaskProblem } from '../../tasks/shared/task-api'
import { uploadHidePhoto } from '../../tasks/cutting/api'
import { PhotoWindow } from '../delivery/PhotoWindow'
import { WAREHOUSE_NS } from '../view/parts'

/**
 * "It has a hole", on the hide in the hands: one press writes it on the hide (the cutter and the office read it there), then a photo when they
 * want one, and Undo for a moment. It needs the network: a hole that only this phone knows helps nobody.
 */

const base = (hideId: string): string => `/inventory/warehouse-phone/hides/${seg(hideId)}`
const said = z.object({ hideId: z.string(), code: z.string(), defects: z.string().nullable(), undoSeconds: z.number().optional() })

export interface HideHoleModel {
  readonly online: boolean
  readonly busy: 'say' | 'back' | 'photo' | null
  readonly written: boolean
  readonly undoOpen: boolean
  readonly photo: 'sent' | 'failed' | null
  readonly problem: string | null
}

export function HideHoleView({ model, onAction }: { readonly model: HideHoleModel; readonly onAction: (action: 'say' | 'back' | 'photo') => void }) {
  const t = useT(WAREHOUSE_NS)
  const fw = useFloorWords(WAREHOUSE_NS)
  const held = !model.online ? t('ask.needsNetwork') : model.busy ? t('busy') : null
  if (!model.written)
    return (
      <div className="fw-wh-hole">
        {model.problem ? <p role="alert" className="fw-wh-sub">{model.problem}</p> : null}
        <FloorButton size="lg" variant="secondary" block className="fw-wh-bad" icon={<CircleAlert />} heldReason={held} onClick={() => onAction('say')}>
          {fw('hole.press')}
        </FloorButton>
      </div>
    )
  return (
    <section className="fw-wh-ask" role="status">
      <strong>{t('hole.written')}</strong>
      {model.problem ? <span role="alert">{model.problem}</span> : null}
      {model.photo === 'sent' ? (
        <p className="fw-wh-told">
          <Check aria-hidden="true" />
          {t('hole.photoSent')}
        </p>
      ) : model.photo === 'failed' ? (
        <span role="alert">{t('hole.photoFailed')}</span>
      ) : null}
      <div className="fw-wh-two">
        {model.photo === 'sent' ? null : (
          <FloorButton size="lg" variant="primary" icon={<Camera />} heldReason={held} onClick={() => onAction('photo')}>
            {fw('hole.photo')}
          </FloorButton>
        )}
        {model.undoOpen ? (
          <FloorButton size="lg" variant="secondary" icon={<RotateCcw />} heldReason={held} onClick={() => onAction('back')}>
            {fw('undo.label')}
          </FloorButton>
        ) : null}
      </div>
    </section>
  )
}

export function HideHole({ hide, api, online, onSignedOut }: { readonly hide: { readonly id: string; readonly code: string }; readonly api: ApiClient; readonly online: boolean; readonly onSignedOut: () => void }) {
  const t = useT(WAREHOUSE_NS)
  const feedback = useConfirmFeedback()
  const [busy, setBusy] = useState<HideHoleModel['busy']>(null)
  const [until, setUntil] = useState<string | null>(null)
  const [photo, setPhoto] = useState<HideHoleModel['photo']>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [camera, setCamera] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const keys = useRef<{ say: string | null; back: string | null }>({ say: null, back: null })
  useEffect(() => {
    if (!until) return
    const clock = window.setInterval(() => setNow(Date.now()), 5_000)
    return () => window.clearInterval(clock)
  }, [until])

  const failed = useCallback(
    (found: TaskProblem) => {
      if (found.kind === 'signedOut') return onSignedOut()
      feedback('error')
      const code = found.kind === 'refused' ? found.code : found.kind
      const own = t(`delivery.refused.${code}`)
      setProblem(own === `delivery.refused.${code}` ? t('hole.failed') : own)
    },
    [feedback, onSignedOut, t],
  )
  const press = async (action: 'say' | 'back' | 'photo') => {
    setProblem(null)
    if (action === 'photo') return setCamera(true)
    setBusy(action)
    // The same key until the office answered: a lost answer is no second hole.
    const key = (keys.current[action] ??= newIdempotencyKey())
    const answer = await floorWrite(api, 'POST', `${base(hide.id)}/${action === 'say' ? 'hole' : 'hole/back'}`, { schema: said, idempotencyKey: key })
    setBusy(null)
    if (!answer.ok) return failed(answer.problem)
    keys.current = { say: null, back: null }
    feedback('success')
    setNow(Date.now())
    setUntil(answer.value.undoSeconds === undefined ? null : new Date(Date.now() + answer.value.undoSeconds * 1_000).toISOString())
    if (action === 'back') setPhoto(null)
  }
  const send = async (blob: Blob) => {
    setCamera(false)
    setBusy('photo')
    const answer = await uploadHidePhoto(api, hide.id, blob, mediaName(hide.code, 'photo', new Date(), blob.type), base(hide.id))
    setBusy(null)
    if (!answer.ok && answer.problem.kind === 'signedOut') return onSignedOut()
    feedback(answer.ok ? 'success' : 'error')
    setPhoto(answer.ok ? 'sent' : 'failed')
  }
  return (
    <>
      <HideHoleView model={{ online, busy, written: until !== null, undoOpen: until !== null && now < Date.parse(until) - 5_000, photo, problem }} onAction={(action) => void press(action)} />
      <PhotoWindow open={camera} title={t('hole.photo')} onPhoto={(blob) => void send(blob)} onClose={() => setCamera(false)} />
    </>
  )
}
