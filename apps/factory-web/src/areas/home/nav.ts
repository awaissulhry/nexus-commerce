import { BarChart3, Bell, BellRing, CheckCheck, Gauge, Home, Inbox, LayoutDashboard, ListTodo, Sun } from 'lucide-react'
// owb- (order workflow): Design desk.
import { Palette } from 'lucide-react'
import type { OfficeAreaNav } from '../../shell/nav/office-nav'

/**
 * Home (design 01 area 1 "Home"; A2 §1.4 "Home"; owr-b-2, the Owner's pick E: its word is the order workflow design's "Today" /
 * "Oggi", its address stays /home). Labels are message keys (`shell:` = messages/<locale>/shell.json).
 * Main (no label on screen), in the tree's order: Today (SCR-029, B-W1-52), Approvals (SCR-030, B-W1-21: quote approvals in
 * W1), My tasks (SCR-233, B-W2a-40), Notifications (SCR-005, B-W2a-40), Mail to sort (SCR-019, B-W0-31). Insights:
 * Alerts (SCR-234, B-W2a-78); its other pages come with their steps (W2a/W2b).
 */
export const officeArea: OfficeAreaNav = {
  order: 1,
  area: {
    id: 'home',
    label: 'shell:nav.home.area',
    href: '/home',
    icon: Home,
    phone: 'tab',
    sections: [
      {
        id: 'home-top',
        label: 'shell:nav.home.main',
        hideLabel: true,
        noCrumb: true,
        items: [
          // SCR-029 (B-W1-52): what needs me now, my flow and my lists. Every office role holds home.view.
          { id: 'home-today', label: 'shell:nav.home.today', href: '/home/today', icon: Sun, permission: 'home.view' },
          // owb- (S2 of7, base settle 7): Design desk — the Factory designer's page (floor asks, help asked, designs waiting for
          // approval, scan codes to place) over the orders it is on (orders.view.own; the Owner by every permission). DECLARED:
          // shows once its page is built. After Today, so nobody's first page moves.
          { id: 'home-design-desk', label: 'shell:nav.home.designDesk', href: '/home/design-desk', icon: Palette, permission: 'orders.view.own' },
          // SCR-030 (B-W1-21): the requests that wait for my yes, my own requests, recent decisions (quotes in W1).
          { id: 'home-approvals', label: 'shell:nav.home.approvals', href: '/home/approvals', icon: CheckCheck, permission: 'home.view' },
          // SCR-233 (B-W2a-40): my tasks on any record (or of their own); reading them is reaching Home.
          { id: 'home-tasks', label: 'shell:nav.home.tasks', href: '/home/tasks', icon: ListTodo, permission: 'home.view' },
          // SCR-005 (B-W2a-40): everything the system told me (each person their own), with done and snooze.
          { id: 'home-notifications', label: 'shell:nav.home.notifications', href: '/home/notifications', icon: Bell, permission: 'home.view' },
          // SCR-019 (B-W0-31): received mail no record took. Sales, buyers and the owner.
          { id: 'home-mail-to-sort', label: 'shell:nav.home.mailToSort', href: '/home/mail-to-sort', icon: Inbox, permission: 'email.triage' },
        ],
      },
      // B-W2a-79 + B-W2a-78: Insights (design 01 "Insights · Analisi") › Reports (SCR-104: the report library, each report obeying
      // the person's data permissions) and Alerts (SCR-234: the open alerts of the records I may see, and the exception rules).
      // Dashboards and the KPI library (W2b) join this group.
      {
        id: 'home-insights',
        label: 'shell:nav.home.insights',
        items: [
          // B-W2b-434: Dashboards (SCR-031 / SCR-103: one per role and the Owner's group view), first of Insights as the tree orders
          // them; made of the KPI library's KPIs, so it opens with home.kpis.view (each number asks its own rights).
          { id: 'home-dashboards', label: 'shell:nav.home.dashboards', href: '/home/dashboards', icon: LayoutDashboard, permission: 'home.kpis.view' },
          { id: 'home-reports', label: 'shell:nav.home.reports', href: '/home/reports', icon: BarChart3, permission: 'home.reports.view' },
          // B-W2b-433: the KPI library (SCR-249: every KPI with its plain definition and its value now; a KPI's record SCR-470),
          // between Reports and Alerts as the tree orders them.
          { id: 'home-kpis', label: 'shell:nav.home.kpis', href: '/home/kpis', icon: Gauge, permission: 'home.kpis.view' },
          { id: 'home-alerts', label: 'shell:nav.home.alerts', href: '/home/alerts', icon: BellRing, permission: 'alerts.view' },
        ],
      },
    ],
  },
}
