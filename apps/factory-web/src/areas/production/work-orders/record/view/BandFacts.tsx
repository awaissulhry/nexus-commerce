'use client'

import Link from 'next/link'
import { Tag } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import type { WorkOrder } from '../../../_shared/api'
import { customerFactOf, doneFact } from '../overview/model'
import type { WorkOrderRecordModel } from '../record-model'
// F-PR-21: the supervisor fact ("Supervisor Bea Esempio · this order", "You muted this order").
import { supervisorFactOf } from '../../../../_shared/production-supervisor/model'
import { SupervisorFact } from '../../../../_shared/production-supervisor/view/SupervisorFact'

/**
 * F-PR-05a — the band's facts (06-tree A.4 O-WO-band; 09-design §2(c) band meta): the customer (a link to it with parties.view, else
 * its code; "Mixed customers (made before the rule)" for an older work order of several) and % done (finished ÷ pieces; "Not released
 * yet" before the release). F-PR-21: the supervisor fact follows (by name: inside one record only; no customer order: none).
 * owr-b-5a (plan § 3 D12, sample band 3): the facts are the design band's chips; the sales orders and their POs left them for the band's
 * words (`ref`, WorkOrderRecordView).
 * owr-b-12 (12.4; BASE look B-9; the design's band rule: ONE status + its flags, ONE row on a PC; prototype ui.js basketCard :102-105 and
 * rec.js order list :180-181 show "who" first, then the progress and the late flag): the band keeps the customer, % done and the
 * supervisor as a PLAIN chip (the Owner, 2026-11-30: its Change… and Ask are lines of the ⋯). The health and who it waits on went to
 * the Overview, where the Health card draws both (lib/production/health/view/HealthCard).
 */
export function BandFacts({ workOrder, model }: { workOrder: WorkOrder; model: WorkOrderRecordModel }) {
  const t = useT('production')
  const fact = customerFactOf(workOrder)
  const done = doneFact(workOrder)
  return (
    <>
      {fact.kind === 'customer' ? (
        model.partiesView ? (
          <Link className="fw-pr-link" href={`${model.prefix}/sales/customers/${encodeURIComponent(fact.id)}`} title={t('band.customerOpen', { name: fact.name })}>
            {fact.name}
          </Link>
        ) : (
          <span>{fact.code}</span>
        )
      ) : fact.kind === 'mixed' ? (
        <Tag tone="warning">{t('customer.mixed')}</Tag>
      ) : null}
      <Tag tone="neutral">{t(done.key, done.params)}</Tag>
      {/* F-PR-21: the supervisor fact (the work order's own read, B-PR-42a: by name inside this one record); owr-b-12: a plain chip. */}
      {model.supervisor && <SupervisorFact face="chip" fact={supervisorFactOf(workOrder)} held={null} />}
    </>
  )
}
