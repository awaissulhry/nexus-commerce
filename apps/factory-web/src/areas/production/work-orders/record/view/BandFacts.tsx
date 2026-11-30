'use client'

import Link from 'next/link'
import { Tag } from '@nexus/ui/primitives'
import { useT } from '../../../../../lib/i18n/provider'
import type { WorkOrder } from '../../../_shared/api'
import { customerFactOf } from '../overview/model'
import type { WorkOrderRecordModel } from '../record-model'
// F-PR-21: the supervisor fact ("Supervisor Bea Esempio · this order", "You muted this order").
import { supervisorFactOf } from '../../../../_shared/production-supervisor/model'
import { SupervisorFact } from '../../../../_shared/production-supervisor/view/SupervisorFact'

/**
 * F-PR-05a — the band's facts (06-tree A.4 O-WO-band; 09-design §2(c) band meta): the customer (a link to it with parties.view, else
 * its code; "Mixed customers (made before the rule)" for an older work order of several). F-PR-21: the supervisor fact follows (by name:
 * inside one record only; no customer order: none).
 * owr-b-5a (plan § 3 D12, sample band 3): the facts are the design band's chips; the sales orders and their POs left them for the band's
 * words (`ref`, WorkOrderRecordView).
 * owr-b-12 (12.4; the Owner, 2026-11-30): the supervisor is a PLAIN chip (its Change… and Ask are lines of the ⋯); health and who it
 * waits on went to the Overview's Health card.
 * owr-b-14 (14.1; BASE look B-9; the design's band rule — prototype js/rec.js:80-81 the office order band: `ref` = the customer's name,
 * `chips` = ONE status + its flags (ui.js:49 lateFlag, the on-hold, restricted and problem flags), nothing else; prod.js:64 and
 * rec.js:189 the same): the customer is the band's words before its orders (BandCustomer, in `ref`; on a phone the design hides the ref,
 * v2.css:396), and the chips here are only flags — Mixed customers (a warning of an older work order) and the Owner's plain supervisor
 * chip. "% done" left the band (the Overview's size run says Cut · In bundles · Sewn · Finished "n of N").
 */
export function BandCustomer({ workOrder, model }: { workOrder: WorkOrder; model: WorkOrderRecordModel }) {
  const t = useT('production')
  const fact = customerFactOf(workOrder)
  if (fact.kind !== 'customer') return null
  return model.partiesView ? (
    <Link className="fw-pr-link" href={`${model.prefix}/sales/customers/${encodeURIComponent(fact.id)}`} title={t('band.customerOpen', { name: fact.name })}>
      {fact.name}
    </Link>
  ) : (
    <span>{fact.code}</span>
  )
}

export function BandFacts({ workOrder, model }: { workOrder: WorkOrder; model: WorkOrderRecordModel }) {
  const t = useT('production')
  const fact = customerFactOf(workOrder)
  return (
    <>
      {fact.kind === 'mixed' ? <Tag tone="warning">{t('customer.mixed')}</Tag> : null}
      {/* F-PR-21: the supervisor fact (the work order's own read, B-PR-42a: by name inside this one record); owr-b-12: a plain chip. */}
      {model.supervisor && <SupervisorFact face="chip" fact={supervisorFactOf(workOrder)} held={null} />}
    </>
  )
}
