import { BadgeCheck, BarChart3, FileCheck, FlaskConical, FolderCheck, LayoutGrid, Leaf, ScrollText, ShieldCheck, SlidersHorizontal, Tag } from 'lucide-react'
import type { OfficeAreaNav } from '../../shell/nav/office-nav'

/**
 * Compliance (design 01 area 9 "Compliance / Conformità", Owner answer T1: its own area): what proves a garment
 * may be sold — here the material tests of each lot with the chromium VI release (SCR-054) and the PPE register of
 * complaints, non-conformities and recalls (SCR-113); the product screens step adds the EN 17092 / protector certificate
 * register (SCR-050/051) and the PPE garment labels (SCR-053), in the approved tree's order; W2b-4 adds the status board,
 * declarations, technical files, sourcing & claims, reports and rules & markets (B-W2b-274 checked the whole against the tree).
 * Labels are message keys (`shell:` = messages/<locale>/shell.json).
 */
export const officeArea: OfficeAreaNav = {
  // owr-b-2 (the Owner's pick E: the 13 areas kept, the order workflow design's seven first — Today · Sales · Products · Production ·
  // Finance · People · Warehouse with its Shipping heading — then Planning · Purchasing · Quality · Compliance · Plant · Admin): was 9.
  // owr-b-9 (O14): +1 — the design's Shipping area (7) sits before Warehouse (8).
  order: 12,
  area: {
    id: 'compliance',
    label: 'shell:nav.compliance.area',
    href: '/compliance',
    icon: ShieldCheck,
    phone: 'more',
    sections: [
      {
        id: 'compliance-main',
        label: 'shell:nav.compliance.main',
        hideLabel: true,
        noCrumb: true,
        items: [
          // B-W2b-266 SCR-119: the status board (GET /compliance/status/board, compliance.certificates.view), first of Main (the tree's order).
          { id: 'compliance-status', label: 'shell:nav.compliance.status', href: '/compliance/status', icon: LayoutGrid, permission: 'compliance.certificates.view' },
          // SCR-050/051: EN 17092 garment and EN 1621 protector certificates with their coverage (compliance.certificates.view).
          { id: 'compliance-certificates', label: 'shell:nav.compliance.certificates', href: '/compliance/certificates', icon: BadgeCheck, permission: 'compliance.certificates.view' },
          // B-W2b-268 SCR-052: every DoC and user-information leaflet per style, language and revision (GET /compliance/declarations).
          { id: 'compliance-declarations', label: 'shell:nav.compliance.declarations', href: '/compliance/declarations', icon: FileCheck, permission: 'compliance.certificates.view' },
          // B-W2b-269 SCR-120: one Annex III technical file per certified style (GET /compliance/techfiles, compliance.certificates.view).
          { id: 'compliance-techfiles', label: 'shell:nav.compliance.techfiles', href: '/compliance/techfiles', icon: FolderCheck, permission: 'compliance.certificates.view' },
          // SCR-053: the PPE garment label builder, preview and activation (reading labels is compliance.certificates.view).
          { id: 'compliance-labels', label: 'shell:nav.compliance.labels', href: '/compliance/labels', icon: Tag, permission: 'compliance.certificates.view' },
          // SCR-054: lots with their Cr VI results, supplier documents and the lot release (quality.lots.view).
          { id: 'compliance-tests', label: 'shell:nav.compliance.tests', href: '/compliance/tests', icon: FlaskConical, permission: 'quality.lots.view' },
        ],
      },
      {
        id: 'compliance-safety',
        label: 'shell:nav.compliance.safety',
        items: [
          // SCR-113: the legal register of complaints, non-conformities and recalls (Reg. 2016/425 art. 8).
          { id: 'compliance-register', label: 'shell:nav.compliance.register', href: '/compliance/register', icon: ScrollText, permission: 'compliance.register.view' },
        ],
      },
      // B-W2b-264: Sustainability (design group "Sustainability"; the digital product passport joins it later).
      {
        id: 'compliance-sustainability',
        label: 'shell:nav.compliance.sustainability',
        items: [
          // SCR-215: the sustainability claims register with words, scope, evidence and expiry (Dir. (EU) 2024/825).
          { id: 'compliance-sourcing', label: 'shell:nav.compliance.sourcing', href: '/compliance/sourcing', icon: Leaf, permission: 'compliance.certificates.view' },
        ],
      },
      // B-W2b-272 SCR-261: Compliance › Reports › Compliance reports (GET /compliance/reports/kpis, compliance.reports.view); after
      // Sustainability (the tree's order).
      {
        id: 'compliance-reports',
        label: 'shell:nav.compliance.reportsGroup',
        items: [{ id: 'compliance-reports', label: 'shell:nav.compliance.reports', href: '/compliance/reports', icon: BarChart3, permission: 'compliance.reports.view' }],
      },
      // B-W2b-265 SCR-262: Compliance › Settings › Rules & markets (the tree's last group): the Cr VI rule, the gates, the
      // register of laws and standards, markets, phrases and operators (compliance.certificates.view; Cr VI reads quality.lots.view).
      {
        id: 'compliance-settings',
        label: 'shell:nav.compliance.settingsGroup',
        items: [{ id: 'compliance-settings', label: 'shell:nav.compliance.settings', href: '/compliance/settings', icon: SlidersHorizontal, permission: 'compliance.certificates.view' }],
      },
    ],
  },
}
