'use client'

import { useEffect, useMemo, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { firstName } from '@nexus/factory-domain/auth/partners/welcome-message'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useStateOf } from '../../../../lib/use-state-of'
import { PortalStepUp } from '../portal/view/parts'
import { isStepUpCancelled, useStepUp } from '../../../admin/shared/step-up'
import { revokeInvitation } from '../../../admin/users/partners/api'
import { partnerProblem } from '../../../admin/users/partners/model'
import { messageOf, NS, type LinkToGive } from './model'
import { LinkWindowView } from './view/LinkWindowView'

/** The container of the link's window: the words that go with it, and "Stop the link" (after a fresh code when the last one is old). */
export function LinkWindow({ give, onDone, onStopped, onStop }: { readonly give: LinkToGive | null; readonly onDone: () => void; /** The link is dead: the host closes the window and reads again. */ readonly onStopped: () => void; /** Another act stops it (a new password's link). */ readonly onStop?: ((give: LinkToGive) => Promise<unknown>) | undefined }) {
  const t = useT(NS)
  const access = useT('portal-access')
  const api = useOfficeApi()
  const session = useOfficeSession()
  const { toast } = useToast()
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const [stopping, setStopping] = useStateOf([give?.link], false)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => setProblem(null), [give?.link])
  const message = useMemo(() => (give ? messageOf(give, session.user.displayName, session.company?.name ?? session.tenant.name) : ''), [give, session.user.displayName, session.company?.name, session.tenant.name])
  const stop = async () => {
    if (!give || stopping) return
    setStopping(true)
    setProblem(null)
    try {
      await guard('stepUp.sentence.invite', () => (onStop ? onStop(give) : revokeInvitation(api, give.partyId, give.userId, give.version)))
      toast(t('said.stopped', { name: firstName(give.name) }), 'success')
      onStopped()
    } catch (error) {
      if (!isStepUpCancelled(error)) setProblem(access(partnerProblem(error)))
    } finally {
      setStopping(false)
    }
  }
  return (
    <>
      <LinkWindowView model={{ give, message, stopping, problem }} actions={{ onStop: () => void stop(), onDone }} />
      <PortalStepUp model={stepUp} onSubmit={(code) => void submitStepUp(code)} onClose={cancelStepUp} />
    </>
  )
}
