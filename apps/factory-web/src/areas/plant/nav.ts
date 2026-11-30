import { BellRing, CalendarCheck, CalendarClock, Cog, FileCheck2, FlaskConical, HardHat, ShieldAlert, Shirt, SlidersHorizontal, Stethoscope, Wrench } from 'lucide-react'
import type { OfficeAreaNav } from '../../shell/nav/office-nav'

/**
 * Plant (design 01 area 12 "Plant / Stabilimento", Owner answer T2: maintenance and health & safety in one area): the
 * building, its machines and the people's safety. W2a builds its Maintenance pages (B-W2a-53): Machine requests
 * (SCR-148, the breakdowns reported from the stations), Maintenance jobs (SCR-149) and Machines & tools (SCR-150); the
 * preventive checks, spare parts, downtime and every Health & safety page join with their waves. Labels are message keys
 * (`shell:` = messages/<locale>/shell.json); each row's permission is the one its page's API needs (plant.view).
 */
export const officeArea: OfficeAreaNav = {
  // owr-b-9 (O14): was 12 — the design's Shipping area (7) sits before Warehouse; Plant stays right above Admin.
  order: 13,
  // B-W2b-148: the safety officer (the plans per role) and the data protection officer (the view log) open Health surveillance
  // without its person sections.
  alsoOpens: { 'plant-health': ['safety.health.plans', 'safety.health.views'] },
  area: {
    id: 'plant',
    label: 'shell:nav.plant.area',
    href: '/plant',
    icon: HardHat,
    phone: 'more',
    sections: [
      {
        id: 'plant-maintenance',
        label: 'shell:nav.plant.maintenance',
        items: [
          // SCR-148: breakdowns reported from the stations, triaged in order (GET /plant/requests, plant.view).
          { id: 'plant-requests', label: 'shell:nav.plant.requests', href: '/plant/requests', icon: BellRing, permission: 'plant.view' },
          // SCR-149: maintenance jobs and their hand-back (GET /plant/jobs, plant.view).
          { id: 'plant-jobs', label: 'shell:nav.plant.jobs', href: '/plant/jobs', icon: Wrench, permission: 'plant.view' },
          // B-W2b-142 SCR-266: the statutory checks of the machines — calendar, plans, the check register (GET /plant/checks/plans, plant.view).
          // B-W2b-151: between Maintenance jobs and Machines & tools, the approved tree's order.
          { id: 'plant-preventive', label: 'shell:nav.plant.preventive', href: '/plant/preventive', icon: CalendarClock, permission: 'plant.view' },
          // SCR-150: the machine and equipment register (GET /plant/machines, plant.view).
          { id: 'plant-machines', label: 'shell:nav.plant.machines', href: '/plant/machines', icon: Cog, permission: 'plant.view' },
        ],
      },
      // B-W2b-120: Health & safety — the Safety calendar (SCR-267): every legal safety deadline, the safety organisation and
      // the RLS notice to INAIL (GET /safety/calendar, safety.view).
      {
        id: 'plant-safety',
        label: 'shell:nav.plant.safety',
        items: [
          // B-W2b-144: the risk assessment (SCR-209) — the DVR per site with its versions and signatures, the improvement plan, the role sheets (GET /safety/risk/assessments, safety.view).
          { id: 'plant-risk', label: 'shell:nav.plant.risk', href: '/plant/risk', icon: FileCheck2, permission: 'safety.view' },
          // B-W2b-149: Incidents (SCR-210), injuries, near misses and hazards with the INAIL deadline (GET /safety/incidents, safety.incidents.view).
          { id: 'plant-incidents', label: 'shell:nav.plant.incidents', href: '/plant/incidents', icon: ShieldAlert, permission: 'safety.incidents.view' },
          // B-W2b-147: PPE for workers — who lacks what, issues and receipts, kits per role, the catalogue (GET /safety/ppe/gaps, safety.view).
          { id: 'plant-ppe', label: 'shell:nav.plant.ppe', href: '/plant/ppe', icon: Shirt, permission: 'safety.view' },
          // B-W2b-148: Health surveillance (SCR-212), the protected page (GET /safety/health, safety.health.view; alsoOpens above).
          { id: 'plant-health', label: 'shell:nav.plant.health', href: '/plant/health', icon: Stethoscope, permission: 'safety.health.view' },
          // B-W2b-143: the chemical register, the safety data sheets and the cabinet QR (GET /safety/chemicals, safety.view).
          { id: 'plant-chemicals', label: 'shell:nav.plant.chemicals', href: '/plant/chemicals', icon: FlaskConical, permission: 'safety.view' },
          { id: 'plant-calendar', label: 'shell:nav.plant.calendar', href: '/plant/calendar', icon: CalendarCheck, permission: 'safety.view' },
        ],
      },
      // B-W2a-73: Plant settings (SCR-241), its W2a section "Symptoms on the floor" (GET /plant/symptoms, plant.view);
      // B-W2b-141 adds routing and escalation, the unsafe lock, check types and incidents (each read with plant.view or its own right).
      {
        id: 'plant-settings',
        label: 'shell:nav.plant.settingsGroup',
        items: [{ id: 'plant-settings', label: 'shell:nav.plant.settings', href: '/plant/settings', icon: SlidersHorizontal, permission: 'plant.view' }],
      },
    ],
  },
}
