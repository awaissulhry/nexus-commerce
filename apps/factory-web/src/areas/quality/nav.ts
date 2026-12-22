import { BarChart3, CircleCheck, ClipboardCheck, FileWarning, Hand, ListChecks, ListTodo, ListTree, MessageSquareWarning, Scale } from 'lucide-react'
import type { OfficeAreaNav } from '../../shell/nav/office-nav'

/**
 * Quality (design 01 area 8 "Quality / Qualità"): checking what we make — final inspections, their release by
 * an inspector who made none of the garments, the release reversals and the goods on hold (Owner answer Q3: reached
 * from Inspections before the Holds page of W2a). Labels are message keys (`shell:` = messages/<locale>/shell.json).
 * B-W1-34/43/45 part 2 build Inspections (SCR-075, the record SCR-076); B-W2a-67 Holds (SCR-078, Main) and Settings ›
 * Defects & dispositions (SCR-079); Nonconformances and the quality system join with their own steps.
 */
export const officeArea: OfficeAreaNav = {
  // owr-b-2 (the Owner's pick E: the 13 areas kept, the order workflow design's seven first — Today · Sales · Products · Production ·
  // Finance · People · Warehouse with its Shipping heading — then Planning · Purchasing · Quality · Compliance · Plant · Admin): was 8.
  // owr-b-9 (O14): +1 — the design's Shipping area (7) sits before Warehouse (8).
  order: 11,
  area: {
    id: 'quality',
    label: 'shell:nav.quality.area',
    href: '/quality',
    icon: ClipboardCheck,
    phone: 'more',
    sections: [
      {
        id: 'quality-main',
        label: 'shell:nav.quality.main',
        hideLabel: true,
        noCrumb: true,
        items: [
          // The final check of finished garments and their release in one press (quality.inspections.view).
          { id: 'quality-check', label: 'shell:nav.quality.check', href: '/quality/check', icon: CircleCheck, permission: 'quality.inspections.view' },
          // SCR-075 / SCR-076: final inspections, releases, reversals and what is on hold (quality.inspections.view).
          { id: 'quality-inspections', label: 'shell:nav.quality.inspections', href: '/quality/inspections', icon: ClipboardCheck, permission: 'quality.inspections.view' },
          // B-W2a-67 SCR-078: everything on hold — lots, hides, work orders, bundles, garments, shipments (quality.holds.view).
          { id: 'quality-holds', label: 'shell:nav.quality.holds', href: '/quality/holds', icon: Hand, permission: 'quality.holds.view' },
        ],
      },
      // B-W2a-68 + B-W2a-65: Quality › Problems › Nonconformances (SCR-144 list and board, SCR-145 the record; quality.ncr.view)
      // and Complaints (SCR-113 W2a part; quality.complaints.view).
      {
        id: 'quality-problems',
        label: 'shell:nav.quality.problems',
        items: [
          { id: 'quality-ncr', label: 'shell:nav.quality.ncr', href: '/quality/ncr', icon: FileWarning, permission: 'quality.ncr.view' },
          // B-W2b-119 SCR-146: Corrective actions (CAPA and 8D), between Nonconformances and Complaints (quality.capa.view).
          { id: 'quality-capa', label: 'shell:nav.quality.capa', href: '/quality/capa', icon: ListChecks, permission: 'quality.capa.view' },
          { id: 'quality-complaints', label: 'shell:nav.quality.complaints', href: '/quality/complaints', icon: MessageSquareWarning, permission: 'quality.complaints.view' },
        ],
      },
      // B-W2b-138 SCR-147: Quality › Reports › Quality reports (GET /quality/reports/kpis, quality.reports.view); before Settings (the tree's order).
      {
        id: 'quality-reports',
        label: 'shell:nav.quality.reportsGroup',
        items: [{ id: 'quality-reports', label: 'shell:nav.quality.reports', href: '/quality/reports', icon: BarChart3, permission: 'quality.reports.view' }],
      },
      {
        // B-W2a-67 SCR-079: Settings › Defects & dispositions (the defect library and the disposition codes).
        id: 'quality-settings',
        label: 'shell:nav.quality.settings',
        items: [
          // B-W2b-104 SCR-077: Settings › Inspection plans & AQL (plans, AQL profiles, when inspections are created, the calculator; quality.plans.view).
          { id: 'quality-plans', label: 'shell:nav.quality.plans', href: '/quality/plans', icon: ListTodo, permission: 'quality.plans.view' },
          { id: 'quality-defects', label: 'shell:nav.quality.defects', href: '/quality/defects', icon: ListTree, permission: 'quality.defects.view' },
          // B-W2b-118 SCR-260: Settings › Quality rules (who may sign what, alerts and escalation, result rules; quality.rules.view).
          { id: 'quality-rules', label: 'shell:nav.quality.rules', href: '/quality/settings', icon: Scale, permission: 'quality.rules.view' },
        ],
      },
    ],
  },
}
