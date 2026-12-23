'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors'
import { WithMessages } from '../../../record-panels/i18n'
import { useAskFiles } from '../../customer/answers/use-files'
import { PhotoViewer } from '../../customer/returns/view/Dialogs'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../shell/frame'
import { PortalRecordFrame } from '../../shell/record/PortalRecordFrame'
import { PortalThread } from '../../shell/thread/PortalThread'
import { mayApprove, NotInAccessHere, useOffline } from '../orders/parts'
import { fetchClaim, sendClaimFile, type Claim, type ClaimAnswer, type ClaimFile } from './api'
import { claimBandOf } from './band'
import { asksMore, bodyOf, fileProblem, FILES_MAX, isPicture, missingIn, NS, readsClaims, refusalOf, type Draft } from './model'
import { useClaimAnswer } from './use-answer'
import type { PickedFile } from './view/AnswerDialog'
import { ClaimView } from './view/ClaimView'
import { useClaimWords } from './words'
import { SERVER_DAY_ZONE } from '../../../lib/i18n/clock'

/** `/p/<party>/orders/claims/<id>`: one claim, its answer and its conversation. News, a mail and Home open it here. */
export function SupplierClaimPage({ id }: { readonly id: string }) {
  return (
    <WithMessages namespaces={[NS, 'portal-returns', 'ds-words']}>
      <ClaimContainer id={id} />
    </WithMessages>
  )
}

interface Window {
  readonly draft: Draft
  readonly picked: readonly PickedFile[]
  readonly busy: boolean
  /** The send was pressed once: what is missing is said from then on. */
  readonly pressed: boolean
  readonly problem: string | null
}

const today = (): string => new Date().toLocaleDateString('sv-SE', { timeZone: SERVER_DAY_ZONE })

function ClaimContainer({ id }: { readonly id: string }) {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const words = useClaimWords()
  const { t } = words
  const offline = useOffline()
  const pictures = useAskFiles(api)
  const allowed = readsClaims(frame.me.permissions)
  const [claim, setClaim] = useState<Claim | null>(null)
  const [state, setState] = useState<'loading' | 'error' | 'missing' | 'ready' | 'forbidden'>('loading')
  const [window, setWindow] = useState<Window | null>(null)
  const [big, setBig] = useState<number | null>(null)
  const answerAt = useRef<HTMLElement>(null)

  const load = useCallback(async () => {
    try {
      setClaim(await fetchClaim(api, id))
      setState('ready')
    } catch (error) {
      const kind = isApiError(error) ? error.kind : null
      setState(kind === 'not_found' ? 'missing' : kind === 'forbidden' ? 'forbidden' : 'error')
    }
  }, [api, id])
  useEffect(() => {
    if (allowed) void load()
  }, [allowed, load])
  usePortalLive({ onChange: (change) => (change.fields.supplierClaimId === id || change.type.startsWith('partner_task.') ? void load() : undefined), onReconnect: () => void load() }, allowed)

  /** The window of an answer that waits to go: Undo and a refusal open it again as it was. */
  const kept = useRef<Window | null>(null)
  const answer = useClaimAnswer(
    id,
    words,
    (next) => {
      if (next) {
        kept.current = null
        setClaim(next)
      } else void load()
      frame.refreshTasks()
    },
    (why) => {
      setWindow(kept.current ? { ...kept.current, problem: why } : null)
      kept.current = null
    },
  )

  const shown = claim?.files.filter((file) => file.ready && isPicture(file)) ?? []
  const asked = shown.map((file) => file.id).join(' ')
  useEffect(() => {
    for (const file of shown) pictures.want(asPicture(file))
    // The pictures of the claim that is shown; each is asked for once.
  }, [asked, pictures.want])

  // Answered by somebody else, or closed: there is nothing to answer any more, and the page says how the claim stands now.
  const waits = claim?.state === 'WAITS_YOU'
  useEffect(() => {
    if (!waits) setWindow(null)
  }, [waits])

  // ── the answer ──
  const files = useRef(new Map<string, File>())
  /** Files that went up for an answer that was taken back or refused: they are not sent twice. */
  const sent = useRef(new Map<string, string>())
  const held = frame.me.preview ? t('held.preview') : offline ? t('held.offline') : null
  const press = (kind: ClaimAnswer) => {
    if (!claim || held || answer.now.state === 'soon' || answer.now.state === 'going') return
    if (!asksMore(kind)) {
      kept.current = null
      return answer.press(bodyOf(claim.version, kind, null, []))
    }
    setWindow((now) => now ?? { draft: { answer: kind as Draft['answer'], by: '', words: '' }, picked: [], busy: false, pressed: false, problem: null })
  }
  const add = (chosen: readonly File[]) => {
    const rows = chosen.map((file) => {
      const key = newIdempotencyKey()
      files.current.set(key, file)
      return { key, name: file.name, size: file.size, problem: fileProblem(file) }
    })
    setWindow((now) => (now ? { ...now, picked: [...now.picked, ...rows].slice(0, FILES_MAX) } : now))
  }
  const send = async () => {
    const now = window
    if (!now || !claim || now.busy || held) return
    if (missingIn(now.draft, today())) return setWindow({ ...now, pressed: true })
    if (now.picked.some((file) => file.problem !== null)) return setWindow({ ...now, problem: 'window.badFile' })
    setWindow({ ...now, busy: true, problem: null })
    const ids: string[] = []
    try {
      for (const picked of now.picked) {
        const before = sent.current.get(picked.key)
        const fileId = before ?? (await sendClaimFile(api, id, files.current.get(picked.key)!))
        if (fileId === null) return setWindow({ ...now, picked: now.picked.map((file) => (file.key === picked.key ? { ...file, problem: 'files.problem.checking' } : file)), problem: 'window.badFile' })
        sent.current.set(picked.key, fileId)
        ids.push(fileId)
      }
    } catch (error) {
      return setWindow({ ...now, problem: refusalOf(error).again ? 'window.lostFile' : refusalOf(error).key })
    }
    kept.current = { ...now, busy: false, problem: null }
    setWindow(null)
    answer.press(bodyOf(claim.version, now.draft.answer, now.draft, ids))
  }

  usePortalBand(
    claimBandOf({
      words,
      prefix: frame.prefix,
      claim,
      mayOpenOrders: frame.me.permissions.includes('portal.purchaseOrders.view'),
      answered: answer.now.state === 'soon' || answer.now.state === 'going',
      onAnswer: () => {
        answerAt.current?.scrollIntoView({ block: 'center' })
        ;(answerAt.current?.querySelector('button') ?? answerAt.current)?.focus({ preventScroll: true })
      },
    }),
  )
  if (!allowed || state === 'forbidden') return <NotInAccessHere />

  const admins = (frame.access?.admins ?? []).map((admin) => admin.displayName)
  const photo = big === null ? null : (shown[big] ?? null)
  const photoState = photo ? pictures.of(asPicture(photo)) : null
  return (
    <PortalRecordFrame thread={claim ? <PortalThread type="SupplierClaim" id={claim.id} /> : null} threadLabel={claim ? t('claim.messages', { number: claim.number }) : t('list.title')}>
      <ClaimView
        answerRef={answerAt}
        model={{
          state,
          claim,
          prefix: frame.prefix,
          answer: answer.now,
          held,
          others: claim && !claim.canAnswer && !mayApprove(frame) && admins.length > 0 ? t('answer.askAdmin', { names: admins.join(', ') }) : null,
          pictureOf: (file) => pictures.of(asPicture(file)),
          dialog: window && waits
            ? {
                draft: window.draft,
                picked: window.picked,
                busy: window.busy,
                missing: window.pressed ? missingIn(window.draft, today()) : null,
                problem: window.problem,
                today: today(),
                held,
                mayAdd: frame.me.permissions.includes('portal.upload'),
              }
            : null,
        }}
        actions={{
          onRetry: () => {
            setState('loading')
            void load()
          },
          onAnswer: press,
          onAgain: answer.again,
          onPicture: (file) => setBig(shown.findIndex((entry) => entry.id === file.id)),
          dialog: {
            onDraft: (draft) => setWindow((now) => (now ? { ...now, draft } : now)),
            onFiles: add,
            onRemove: (key) => setWindow((now) => (now ? { ...now, picked: now.picked.filter((file) => file.key !== key), problem: null } : now)),
            onSend: () => void send(),
            onClose: () => setWindow((now) => (now?.busy ? now : null)),
          },
        }}
      />
      {photo && big !== null ? (
        <PhotoViewer
          model={{ photos: shown.map((file) => ({ id: file.id, name: t('files.picture') })), index: big, state: photoState?.state === 'picture' ? 'ready' : photoState?.state === 'error' ? 'error' : 'loading', src: photoState?.state === 'picture' ? photoState.url : null }}
          onIndex={setBig}
          onClose={() => setBig(null)}
          onRetry={() => pictures.want(asPicture(photo), true)}
        />
      ) : null}
    </PortalRecordFrame>
  )
}

const asPicture = (file: ClaimFile) => ({ id: file.id, originalName: file.name, contentType: file.contentType })
