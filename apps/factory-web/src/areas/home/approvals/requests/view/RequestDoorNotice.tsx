'use client'

import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { useLocale, useT } from '../../../../../lib/i18n/provider'
import { WithMessages } from '../../../../../record-panels/i18n'
import { DEPTH_NS } from '../../model'
import { requestWords } from '../../words/request-words'
import '../../approvals.css'
import type { RequestNotice } from '../use-request-review'
import { CR, said, type FollowUp } from '../model'
import type { RequestReviewProps } from './RequestReview'

/** The notice that stands on a page after a request was answered there. Kept apart from the window (RequestReview.tsx), which is large and opens on a press. */
/** The notice's follow-up button: "Lift the hold" / "Clear rush" instead of a generic undo; held without its right (`may`). */
// F-SA-240: its own callback (every door passes its own).
export function FollowUpButton({ followUp, offline, busy, may, onFollowUp }: { followUp: FollowUp; offline: boolean; busy: boolean; may: boolean; onFollowUp?: ((followUp: FollowUp) => void) | undefined }) {
  const t = useT('approvals')
  const heldKey = !may ? `${CR}.followUp.held.${followUp.kind}` : offline ? `${CR}.held.offline` : busy ? `${CR}.held.busy` : null
  return (
    <Button size="sm" heldReason={heldKey ? t(heldKey) : null} onClick={() => !heldKey && onFollowUp?.(followUp)}>
      {t(followUp.kind === 'lift' ? `${CR}.followUp.lift` : `${CR}.followUp.clearRush`)}
    </Button>
  )
}

/** The door's own state of the window (use-request-review-door.ts makes it; a design case may pass one). */
export interface RequestDoorParts {
  readonly window: RequestReviewProps
  readonly notice: RequestNotice | null
  readonly lift: { readonly followUp: FollowUp; readonly busy: boolean; readonly problem: string | null } | null
  readonly can: { readonly lift: boolean; readonly rush: boolean }
  readonly actions?: RequestDoorActions | undefined
}

export interface RequestDoorActions {
  readonly onDismiss?: () => void
  readonly onFollowUp?: (followUp: FollowUp) => void
  readonly onLiftConfirm?: (reason: string) => void
  readonly onLiftClose?: () => void
}

/** The door's notice after an answer, in the page's one banner place (the host puts it there): the request in words, its follow-up. */
export function RequestDoorNoticeBanner({ door }: { door: RequestDoorParts }) {
  return door.notice ? (
    <WithMessages namespaces={[DEPTH_NS, 'approvals', 'sales']}>
      <DoorNotice door={door} notice={door.notice} />
    </WithMessages>
  ) : null
}

function DoorNotice({ door, notice }: { door: RequestDoorParts; notice: RequestNotice }) {
  const t = useT(DEPTH_NS)
  const locale = useLocale()
  const followUp = notice.followUp
  return (
    <Banner
      tone={notice.tone}
      title={t(notice.key, notice.request ? { ...notice.params, request: requestWords(notice.request, locale, t) } : notice.params)}
      action={
        <span className="fw-apv-tags">
          {followUp && <FollowUpButton followUp={followUp} offline={door.window.offline} busy={door.window.busy ?? false} may={followUp.kind === 'lift' ? door.can.lift : door.can.rush} onFollowUp={door.actions?.onFollowUp} />}
          {door.actions?.onDismiss && (
            <Button size="sm" variant="quiet" onClick={door.actions.onDismiss}>
              {t('dismiss')}
            </Button>
          )}
        </span>
      }
    >
      {notice.lines && notice.lines.length > 0 ? notice.lines.map((line) => said(line, locale)).join(' ') : undefined}
    </Banner>
  )
}
