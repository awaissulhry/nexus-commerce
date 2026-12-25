/**
 * Alert Service
 * 
 * Manages alerts for validation failures and data inconsistencies.
 * Supports multiple alert channels (email, in-app, webhooks).
 */

import { prisma } from '@nexus/database'
import { sendEmail } from '../email/transport.js'
import { emitWebhookEvent } from '../webhook-dispatch.service.js'

export enum AlertSeverity {
  INFO = 'INFO',
  WARNING = 'WARNING',
  ERROR = 'ERROR',
  CRITICAL = 'CRITICAL',
}

export enum AlertType {
  ORPHANED_VARIANTS = 'ORPHANED_VARIANTS',
  INCONSISTENT_THEMES = 'INCONSISTENT_THEMES',
  MISSING_ATTRIBUTES = 'MISSING_ATTRIBUTES',
  INVALID_LISTINGS = 'INVALID_LISTINGS',
  SYNC_FAILURE = 'SYNC_FAILURE',
  DATA_CORRUPTION = 'DATA_CORRUPTION',
  PERFORMANCE_DEGRADATION = 'PERFORMANCE_DEGRADATION',
  /** CX.1 — a channel connection needs reconnecting / is degraded / recovered / a credential is about to expire. */
  CONNECTION_HEALTH = 'CONNECTION_HEALTH',
  /** FBA v3 FB-7 — a SKU ran low (Settings › Webhooks "Low stock"). */
  LOW_STOCK = 'LOW_STOCK',
  /** FBA v3 FB-7 — a SKU's supply level changed (Settings › Webhooks "Supply status", FB-6). */
  SUPPLY_STATUS = 'SUPPLY_STATUS',
}

export interface AlertConfig {
  type: AlertType
  severity: AlertSeverity
  threshold: number // Number of issues before alerting
  enabled: boolean
  channels: AlertChannel[]
}

/**
 * Phase E follow-up — bridge from this service's internal AlertType
 * to the canonical webhook event-types in
 * apps/web/src/app/settings/notifications/event-types.ts.
 * Unmapped types stay in-app only.
 */
export const ALERT_TYPE_TO_WEBHOOK_EVENT: Partial<Record<AlertType, string>> = {
  [AlertType.SYNC_FAILURE]: 'SYNC_FAILURE',
  [AlertType.CONNECTION_HEALTH]: 'SYNC_FAILURE',
  // FBA v3 FB-7 (research D-coordination row 33): LOW_STOCK was a webhook event-type a subscriber could tick and
  // nothing ever sent, because only SYNC_FAILURE was mapped here. Both supply types now reach their subscribers.
  [AlertType.LOW_STOCK]: 'LOW_STOCK',
  [AlertType.SUPPLY_STATUS]: 'SUPPLY_STATUS',
}

export interface AlertChannel {
  type: 'EMAIL' | 'WEBHOOK' | 'IN_APP'
  destination: string
  enabled: boolean
}

export interface Alert {
  id: string
  type: AlertType
  severity: AlertSeverity
  title: string
  message: string
  affectedCount: number
  affectedIds?: string[]
  createdAt: Date
  resolvedAt?: Date
  acknowledged: boolean
}

export interface AlertHistory {
  alertId: string
  action: 'CREATED' | 'ACKNOWLEDGED' | 'RESOLVED' | 'ESCALATED'
  timestamp: Date
  details?: Record<string, any>
}

/**
 * Alert Service
 */
export class AlertService {
  private alertConfigs: Map<AlertType, AlertConfig> = new Map()

  constructor() {
    this.initializeDefaultConfigs()
  }

  /**
   * Initialize default alert configurations
   */
  private initializeDefaultConfigs() {
    const defaults: AlertConfig[] = [
      {
        type: AlertType.ORPHANED_VARIANTS,
        severity: AlertSeverity.ERROR,
        threshold: 1,
        enabled: true,
        channels: [
          { type: 'IN_APP', destination: 'admin', enabled: true },
          { type: 'EMAIL', destination: 'admin@nexus.local', enabled: false },
        ],
      },
      {
        type: AlertType.INCONSISTENT_THEMES,
        severity: AlertSeverity.WARNING,
        threshold: 5,
        enabled: true,
        channels: [
          { type: 'IN_APP', destination: 'admin', enabled: true },
        ],
      },
      {
        type: AlertType.MISSING_ATTRIBUTES,
        severity: AlertSeverity.WARNING,
        threshold: 10,
        enabled: true,
        channels: [
          { type: 'IN_APP', destination: 'admin', enabled: true },
        ],
      },
      {
        type: AlertType.INVALID_LISTINGS,
        severity: AlertSeverity.ERROR,
        threshold: 3,
        enabled: true,
        channels: [
          { type: 'IN_APP', destination: 'admin', enabled: true },
        ],
      },
      {
        type: AlertType.SYNC_FAILURE,
        severity: AlertSeverity.CRITICAL,
        threshold: 1,
        enabled: true,
        channels: [
          { type: 'IN_APP', destination: 'admin', enabled: true },
          { type: 'EMAIL', destination: 'admin@nexus.local', enabled: false },
        ],
      },
      {
        // CX.1 — connection health. In-app always; email when NEXUS_CONNECTION_ALERT_EMAIL is set
        // (outbound email is live on prod — never default to a placeholder recipient).
        type: AlertType.CONNECTION_HEALTH,
        severity: AlertSeverity.ERROR,
        threshold: 1,
        enabled: true,
        channels: [
          { type: 'IN_APP', destination: 'admin', enabled: true },
          {
            type: 'EMAIL',
            destination: process.env.NEXUS_CONNECTION_ALERT_EMAIL ?? '',
            enabled: !!process.env.NEXUS_CONNECTION_ALERT_EMAIL,
          },
        ],
      },
      // FBA v3 FB-7 — the supply types: delivered to their webhook subscribers (ALERT_TYPE_TO_WEBHOOK_EVENT); the bell
      // and e-mail for supply levels are sent by services/supply/supply-alert-sender.service.ts per the business's settings.
      {
        type: AlertType.LOW_STOCK,
        severity: AlertSeverity.WARNING,
        threshold: 1,
        enabled: true,
        channels: [{ type: 'IN_APP', destination: 'admin', enabled: true }],
      },
      {
        type: AlertType.SUPPLY_STATUS,
        severity: AlertSeverity.WARNING,
        threshold: 1,
        enabled: true,
        channels: [{ type: 'IN_APP', destination: 'admin', enabled: true }],
      },
    ]

    defaults.forEach((config) => {
      this.alertConfigs.set(config.type, config)
    })
  }

  /**
   * Create an alert
   */
  async createAlert(
    type: AlertType,
    title: string,
    message: string,
    affectedCount: number,
    affectedIds?: string[]
  ): Promise<Alert | null> {
    const config = this.alertConfigs.get(type)

    if (!config || !config.enabled) {
      return null
    }

    // Check if threshold is met
    if (affectedCount < config.threshold) {
      return null
    }

    const alert: Alert = {
      id: `alert-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      type,
      severity: config.severity,
      title,
      message,
      affectedCount,
      affectedIds,
      createdAt: new Date(),
      acknowledged: false,
    }

    // Send to configured channels
    await this.sendAlert(alert, config.channels)

    // Phase E follow-up — fan out to subscriber-configured webhooks
    // via /settings/webhooks. Fire-and-forget so a slow receiver
    // can't delay the alert path. Only AlertTypes that map to one
    // of the canonical event-types (NEW_ORDER, LOW_STOCK,
    // RETURN_REQUEST, SYNC_FAILURE, AI_COMPLETE) get bridged; the
    // other internal AlertTypes (INCONSISTENT_THEMES, etc.) stay
    // in the in-app channel only.
    const webhookEvent = ALERT_TYPE_TO_WEBHOOK_EVENT[type]
    if (webhookEvent) {
      void emitWebhookEvent({
        event: webhookEvent,
        deliveryId: alert.id,
        data: {
          alertType: type,
          severity: config.severity,
          title,
          message,
          affectedCount,
          affectedIds: affectedIds?.slice(0, 50) ?? null,
          createdAt: alert.createdAt.toISOString(),
        },
      })
    }

    // Log alert history
    await this.logAlertHistory(alert.id, 'CREATED', {
      type,
      affectedCount,
    })

    return alert
  }

  /**
   * Send alert to configured channels
   */
  private async sendAlert(alert: Alert, channels: AlertChannel[]): Promise<void> {
    for (const channel of channels) {
      if (!channel.enabled) continue

      try {
        switch (channel.type) {
          case 'EMAIL':
            await this.sendEmailAlert(alert, channel.destination)
            break
          case 'WEBHOOK':
            await this.sendWebhookAlert(alert, channel.destination)
            break
          case 'IN_APP':
            await this.createInAppAlert(alert, channel.destination)
            break
        }
      } catch (error) {
        console.error(`Failed to send ${channel.type} alert:`, error)
      }
    }
  }

  /**
   * Send email alert via the shared transport (TECH_DEBT #51).
   */
  private async sendEmailAlert(alert: Alert, email: string): Promise<void> {
    const sevColor =
      alert.severity === 'CRITICAL' ? '#dc2626'
      : alert.severity === 'ERROR' ? '#ea580c'
      : alert.severity === 'WARNING' ? '#ca8a04'
      : '#0369a1'
    const subject = `[Nexus ${alert.severity}] ${alert.title}`
    const html = `<!doctype html>
<html><body style="font-family:Inter,-apple-system,sans-serif;color:#0f172a;background:#f8fafc;padding:24px;">
  <div style="overflow-wrap:anywhere;max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:24px;">
    <div style="display:inline-block;font-size:11px;font-weight:600;color:#fff;background:${sevColor};padding:3px 10px;border-radius:4px;letter-spacing:0.05em;">${alert.severity}</div>
    <h2 style="margin:12px 0 8px 0;font-size:18px;">${alert.title}</h2>
    <p style="margin:0 0 16px 0;font-size:14px;color:#334155;">${alert.message}</p>
    <p style="margin:0;font-size:13px;color:#64748b;">Affected: ${alert.affectedCount}${alert.affectedIds?.length ? ` · IDs: ${alert.affectedIds.slice(0, 5).join(', ')}${alert.affectedIds.length > 5 ? '…' : ''}` : ''}</p>
    <p style="margin:16px 0 0 0;font-size:11px;color:#94a3b8;">Alert ${alert.id} · ${alert.createdAt.toISOString()}</p>
  </div>
</body></html>`
    const text = `[${alert.severity}] ${alert.title}\n\n${alert.message}\n\nAffected: ${alert.affectedCount}\nAlert ID: ${alert.id}`
    await sendEmail({ to: email, subject, html, text, tag: `alert-${alert.severity.toLowerCase()}` })
  }

  /**
   * Send webhook alert
   */
  private async sendWebhookAlert(alert: Alert, webhookUrl: string): Promise<void> {
    try {
      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alert: alert,
          timestamp: new Date().toISOString(),
        }),
      })

      if (!response.ok) {
        throw new Error(`Webhook returned ${response.status}`)
      }
    } catch (error) {
      console.error(`Failed to send webhook alert to ${webhookUrl}:`, error)
    }
  }

  /**
   * Create in-app alert
   */
  private async createInAppAlert(alert: Alert, destination: string): Promise<void> {
    // Store in database for in-app notification
    console.log(`[IN_APP] Alert for ${destination}:`, alert.title)
  }

  /**
   * Acknowledge an alert
   */
  async acknowledgeAlert(alertId: string): Promise<void> {
    await this.logAlertHistory(alertId, 'ACKNOWLEDGED', {
      acknowledgedAt: new Date(),
    })
  }

  /**
   * Resolve an alert
   */
  async resolveAlert(alertId: string): Promise<void> {
    await this.logAlertHistory(alertId, 'RESOLVED', {
      resolvedAt: new Date(),
    })
  }

  /**
   * Log alert history.
   *
   * Persists each lifecycle transition (CREATED → ACKNOWLEDGED →
   * RESOLVED, or escalations between) into AuditLog with
   * entityType='MonitoringAlert' so the existing audit viewer +
   * forensics tooling cover monitoring alerts the same way they
   * cover product/order edits. Fail-open: audit-write failures
   * don't propagate; the in-memory state is the source of truth
   * for live alerts and the DB row is for after-the-fact review.
   */
  private async logAlertHistory(
    alertId: string,
    action: 'CREATED' | 'ACKNOWLEDGED' | 'RESOLVED' | 'ESCALATED',
    details?: Record<string, any>
  ): Promise<void> {
    try {
      await prisma.auditLog.create({
        data: {
          entityType: 'MonitoringAlert',
          entityId: alertId,
          action: `monitoring-alert-${action.toLowerCase()}`,
          metadata: details ? (details as any) : undefined,
        },
      })
    } catch (err) {
      console.warn(
        `[ALERT_HISTORY] persist failed for ${alertId}:${action}`,
        err instanceof Error ? err.message : err,
      )
    }
  }

  /**
   * Get alert configuration
   */
  getAlertConfig(type: AlertType): AlertConfig | undefined {
    return this.alertConfigs.get(type)
  }

  /**
   * Update alert configuration
   */
  updateAlertConfig(type: AlertType, config: Partial<AlertConfig>): void {
    const existing = this.alertConfigs.get(type)
    if (existing) {
      this.alertConfigs.set(type, { ...existing, ...config })
    }
  }

  /**
   * Get all alert configurations
   */
  getAllAlertConfigs(): AlertConfig[] {
    return Array.from(this.alertConfigs.values())
  }
}

/** CX.1 — process-wide singleton (monitoring.service still constructs its own; both share the same defaults). */
export const alertService = new AlertService()
