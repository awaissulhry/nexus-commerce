'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useT } from '../../../../lib/i18n/provider'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { liveMatches, useLive, useRecordTab, useStepUp } from '../../_shared/hooks'
import { failedAgain, problemKey, qualityCan, ready, reading, type Read } from '../../_shared/model'
import { RecordWaiting } from '../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M parts
import { QUALITY_WAITING } from '../../_shared/parts'
import { getInline, type Inline } from '../depth/api'
import { depthCan } from '../depth/model'
import { DepthMessages } from '../depth/parts'
import { useAmendments } from '../depth/use-amendments'
import { INLINE_TABS, InlineRecordView } from './view/InlineRecordView'
import { Alone } from '../../../../lib/alone/Alone'

const EVENTS = ['in_process_check.', 'inspection_amendment.'] as const

/**
 * `/w/<company>/quality/inspections/inline/<id>?tab=check|decision` (SCR-076-inline): reads the in-process check (GET
 * /quality/inprocess/checks/:id, quality.inprocess.view) and, once decided, its amendments; the line's changes re-read it live.
 */
export function InlineRecord({ checkId }: { checkId: string }) {
  return (
    <DepthMessages>
      <Container checkId={checkId} />
    </DepthMessages>
  )
}

function Container({ checkId }: { checkId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const t = useT('quality')
  const can = useMemo(() => qualityCan(session.permissions), [session.permissions])
  const depth = useMemo(() => depthCan(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const tab = useRecordTab(INLINE_TABS)
  const [read, setRead] = useState<Read<Inline>>(reading())
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)

  const load = useCallback(async () => {
    if (!depth.inprocessView) return
    try {
      setRead(ready(await getInline(api, checkId)))
    } catch (error) {
      setRead(failedAgain(problemKey(error)))
    }
  }, [api, checkId, depth.inprocessView])

  useEffect(() => {
    void load()
  }, [load])

  const amendments = useAmendments({ api, kind: 'InProcessCheck', id: checkId, enabled: read.value?.status === 'DECIDED', guard, onSigned: () => void load() })

  useLive(
    (change) => {
      if (!liveMatches(change, EVENTS)) return
      void load()
      if (change.type.startsWith('inspection_amendment.')) void amendments.load()
    },
    () => void load(),
  )

  // owr-b-6b (D12, R1): before the record is read — no right, failed or missing, loading — the same design band (the way back, the
  // state's title) and today's state card in the body.
  const back = { href: `${prefix}/quality/inspections?kind=inline`, label: t('record.back') }
  if (!depth.inprocessView) return <RecordWaiting look={QUALITY_WAITING} recordType="InProcessCheck" back={back} problem="problem.forbidden" />
  if (read.problem) return <RecordWaiting look={QUALITY_WAITING} recordType="InProcessCheck" back={back} problem={read.problem} onRetry={() => void load()} />
  if (!read.value) return <RecordWaiting look={QUALITY_WAITING} recordType="InProcessCheck" back={back} />

  return (
    <InlineRecordView
      alone={amendments.state.read?.value?.alone ? <Alone says={amendments.state.read.value.alone} companyId={amendments.state.read.value.record.companyId} onSwitched={() => void amendments.load()} /> : undefined}
      model={{ prefix, tab, read: read.value, depth, workOrdersView: can.workOrdersView, amendments: amendments.state }}
      stepUp={stepUp}
      actions={{
        onStepUpSubmit: (code) => void submitStepUp(code),
        onStepUpCancel: cancelStepUp,
        onOpen: amendments.open,
        onDraft: amendments.setDraft,
        onRefuseReason: amendments.setRefuseReason,
        onRequest: () => void amendments.request(),
        onSign: (id) => void amendments.sign(id),
        onRefuse: () => void amendments.refuse(),
        onRetry: () => void amendments.load(),
        onDismiss: amendments.dismiss,
      }}
    />
  )
}
