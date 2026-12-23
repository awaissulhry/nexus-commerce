import { Activity, BarChart3, BellRing, ClipboardCheck, ClipboardList, Factory, Kanban, Layers, Recycle, Scissors, SlidersHorizontal } from 'lucide-react'
// B-W2b-234: Work instructions' icon.
import { BookOpenCheck } from 'lucide-react'
// F-PR-04: Production › Overview's icon.
import { LayoutDashboard } from 'lucide-react'
// owb- (order workflow): Baskets board, Chains, Teams, Order structures.
import { LayoutGrid, Route, Users, Workflow } from 'lucide-react'
// Now: what waits, why, and who has it.
import { ListTodo } from 'lucide-react'
// S5 N26: Who had what.
import { History } from 'lucide-react'
// owr- (order workflow, the rest): Tell the office.
import type { OfficeAreaNav } from '../../shell/nav/office-nav'

/**
 * Production (design 01 area 7 "Production / Produzione"; A2 §1.4 "Production": Main › Floor now, Work orders). Labels are message
 * keys (`shell:` = messages/<locale>/shell.json). Each row's permission is the one its page's API needs: workorders.view
 * (planner, production manager, sales, warehouse, quality inspector, floor supervisor, read-only; the owner). The later
 * pages (Dispatch, Cutting, Bundles, Labour & corrections, Scrap & rework …, Floor rules) join with their steps.
 */
export const officeArea: OfficeAreaNav = {
  // Order structures opens for who keeps the structures and for who keeps the rules that pick one: for nobody else, so nobody else reads its row.
  alsoOpens: { 'production-order-structures': ['production.structures.rules'] },
  // owr-b-2 (the Owner's pick E: the 13 areas kept, the order workflow design's seven first — Today · Sales · Products · Production ·
  // Finance · People · Warehouse with its Shipping heading — then Planning · Purchasing · Quality · Compliance · Plant · Admin): was 7.
  // N21 (2026-12-17): 3, with Design (4) right under it.
  order: 3,
  area: {
    id: 'production',
    label: 'shell:nav.production.area',
    href: '/production',
    icon: Factory,
    phone: 'more',
    sections: [
      {
        id: 'production-main',
        label: 'shell:nav.production.main',
        hideLabel: true,
        noCrumb: true,
        items: [
          // owb-fl-lm9 (LM look row 28; lead 88, shared-asks 21:2x item 3): the prototype's four come FIRST, in its order — Baskets
          // board (its number: the baskets on the board, shell/office/use-nav-counts.ts) · Teams · Order structures · Chains — and every
          // other Production page follows in today's order (plan § 5 E: nothing is lost). `/production` opens the first one a person may.
          // Baskets board (S5 fl9): every basket of the floor, by department; Teams (S3 ss7): a column a team, its load, who owns which
          // order's work; Order structures (S3 ss8): how an order is handled (steps, team, people) and the rules that pick one (keeping
          // them: production.structures.*); Chains (S5 fl9): the production lines of standard products. Their reads take workorders.view, but for
          // Order structures (alsoOpens above).
          // Production's ONE page in four tabs (areas/production/_shared/view/ProductionTabs.tsx) opens with Now: what waits, why, and who
          // has it (GET /production/now). `/production` opens it.
          { id: 'production-now', label: 'shell:nav.production.now', href: '/production/now', icon: ListTodo, permission: 'workorders.view' },
          { id: 'production-baskets', label: 'shell:nav.production.baskets', href: '/production/baskets', icon: LayoutGrid, permission: 'workorders.view', badge: 'production.baskets.onBoard' },
          // owr-b-4 (prototype pageCount 'teams', 'rules'; shell/office/use-nav-counts.ts): Teams = the orders with no team yet (its board's
          // "No team yet", the shell's site); Order structures = its rules never used (only for a reader of the rules: .manage or .rules).
          { id: 'production-teams', label: 'shell:nav.production.teams', href: '/production/teams', icon: Users, permission: 'workorders.view', badge: 'production.teams.noTeam', badgeTone: 'yellow' },
          { id: 'production-order-structures', label: 'shell:nav.production.orderStructures', href: '/production/order-structures', icon: Workflow, permission: 'production.structures.manage', badge: 'production.orderStructures.neverUsed', badgeTone: 'yellow' },
          { id: 'production-chains', label: 'shell:nav.production.chains', href: '/production/chains', icon: Route, permission: 'workorders.view' },
          // F-PR-04 (production plan §5): Production › Overview (the area's first page until owb-fl-lm9) — every customer's
          // production on one page, each number a door to Work orders with its filters (GET /production/overview, workorders.view).
          { id: 'production-overview', label: 'shell:nav.production.overview', href: '/production/overview', icon: LayoutDashboard, permission: 'workorders.view' },
          // SCR-073: the floor at a glance (WIP per operation, late work orders), live from the scans.
          { id: 'production-floor', label: 'shell:nav.production.floor', href: '/production/floor', icon: Activity, permission: 'workorders.view' },
          // SCR-069 … SCR-072: the list and the work order studio.
          { id: 'production-work-orders', label: 'shell:nav.production.workOrders', href: '/production/work-orders', icon: ClipboardList, permission: 'workorders.view' },
          // B-W2b-56: Dispatch (SCR-138, design production.dispatch): load against minutes, lanes by line and station, assign and move.
          { id: 'production-dispatch', label: 'shell:nav.production.dispatch', href: '/production/dispatch', icon: Kanban, permission: 'production.dispatch.view' },
          // S5 N26 (owner round 2026-12-17): Who had what — every give, take back, start for, done for and move (GET /production/history).
          { id: 'production-history', label: 'shell:nav.production.history', href: '/production/history', icon: History, permission: 'production.dispatch.view' },
        ],
      },
      {
        // B-W2a-60: Cutting room › Cutting (SCR-238, design production.cutting): one cut per work order, the tiles, yield.
        id: 'production-cutting-room',
        label: 'shell:nav.production.cuttingRoom',
        items: [
          { id: 'production-cutting', label: 'shell:nav.production.cutting', href: '/production/cutting', icon: Scissors, permission: 'production.cutting.view' },
          // B-W2b-59: Bundles (SCR-259, design production.bundles): where every bundle is, scan-pattern checks, the bundle record.
          { id: 'production-bundles', label: 'shell:nav.production.bundles', href: '/production/bundles', icon: Layers, permission: 'production.bundles.view' },
        ],
      },
      {
        // B-W2a-60: Floor control › Scrap & rework (SCR-140, design production.scrap): pareto, rows, replacements.
        id: 'production-floor-control',
        label: 'shell:nav.production.floorControl',
        items: [
          // B-W2b-57: Labour & corrections (SCR-139, SCR-143, design production.labour): the legal basis, one queue, line days, the changes.
          // B-W2b-151: first of Floor control, the approved tree's order (Labour & corrections, Scrap & rework, Help calls).
          { id: 'production-labour', label: 'shell:nav.production.labour', href: '/production/labour', icon: ClipboardCheck, permission: 'production.labour.view' },
          { id: 'production-scrap', label: 'shell:nav.production.scrap', href: '/production/scrap', icon: Recycle, permission: 'production.scrap.view' },
          // B-W2b-58: Help calls (SCR-142, design production.calls): the calls with response and resolve times, who is called.
          { id: 'production-calls', label: 'shell:nav.production.calls', href: '/production/calls', icon: BellRing, permission: 'production.calls.view' },
          // B-W2b-234: Work instructions (SCR-141, design production.instructions): photo and video instructions per operation.
          { id: 'production-instructions', label: 'shell:nav.production.instructions', href: '/production/instructions', icon: BookOpenCheck, permission: 'production.instructions.view' },
        ],
      },
      {
        // B-W2a-38: Reports (design production.reports): the daily production report, per line, style and size.
        id: 'production-reports',
        label: 'shell:nav.production.reports',
        items: [{ id: 'production-reports-page', label: 'shell:nav.production.reportsPage', href: '/production/reports', icon: BarChart3, permission: 'production.reports.view' }],
      },
      {
        id: 'production-settings',
        label: 'shell:nav.production.settings',
        // SCR-074: per site, who floor records name (the monitoring switch with its legal basis) and the floor's codes.
        items: [
          { id: 'production-floor-rules', label: 'shell:nav.production.floorRules', href: '/production/settings', icon: SlidersHorizontal, permission: 'production.settings.view' },
        ],
      },
    ],
  },
}
