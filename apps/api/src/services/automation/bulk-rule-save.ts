/**
 * BO-AUTO AUTO-2 — saving a bulk-operations automation rule. A price or stock step waits for a person by default
 * (`requireApproval` absent = true, bulk-ops-actions.ts `runOrQueueJob`). When a save turns that OFF on such a step, the
 * same transaction writes an AuditLog row naming who did it: either both are saved or neither.
 */
import prisma from '../../db.js'
import { ruleLiveChanges } from './bulk-ops-actions.js'

type Json = Record<string, unknown>

/** The steps (by place, from 0) that change live prices or stock and run without approval. */
export async function stepsWithoutApproval(actions: unknown): Promise<number[]> {
  if (!Array.isArray(actions)) return []
  const out: number[] = []
  for (const [index, action] of (actions as unknown[]).entries()) {
    if (!action || typeof action !== 'object' || (action as Json).requireApproval !== false) continue
    const changes = await ruleLiveChanges([action])
    if (changes.prices || changes.stock) out.push(index)
  }
  return out
}

/** The stored step as JSON with its keys in a fixed order, so equal steps give equal text. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.keys(value as Json).sort().filter((k) => (value as Json)[k] !== undefined)
    return `{${entries.map((k) => `${JSON.stringify(k)}:${stableJson((value as Json)[k])}`).join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

/**
 * Steps that run without approval after the save and did not before, compared by CONTENT, not by place: moving a step
 * is no change, and deleting one off-step while adding another off-step is a new one. Duplicates count (a multiset):
 * two equal off-steps where there was one gives one new step. Returns places after the save (from 0).
 */
export async function newlyWithoutApproval(before: unknown, after: unknown): Promise<number[]> {
  const was = new Map<string, number>()
  for (const index of await stepsWithoutApproval(before)) {
    const key = stableJson((before as unknown[])[index])
    was.set(key, (was.get(key) ?? 0) + 1)
  }
  const out: number[] = []
  for (const index of await stepsWithoutApproval(after)) {
    const key = stableJson((after as unknown[])[index])
    const left = was.get(key) ?? 0
    if (left > 0) was.set(key, left - 1)
    else out.push(index)
  }
  return out
}

function auditRow(ruleId: string, userId: string | null, steps: number[], name: string) {
  return {
    entityType: 'AutomationRule',
    entityId: ruleId,
    action: 'approval-off',
    userId: userId?.startsWith('api-key:') ? null : userId,
    before: { requireApproval: true },
    after: { requireApproval: false },
    metadata: { domain: 'bulk-operations', ruleName: name, steps: steps.map((index) => index + 1), actor: userId },
  }
}

/** Create the rule; an approval-off audit row in the same transaction when a step runs without approval. */
export async function createBulkRule(data: Json & { name: string; actions: unknown }, userId: string | null) {
  const off = await stepsWithoutApproval(data.actions)
  return prisma.$transaction(async (tx) => {
    const rule = await tx.automationRule.create({ data: data as never })
    if (off.length > 0) await tx.auditLog.create({ data: auditRow(rule.id, userId, off, rule.name) as never })
    return rule
  })
}

/** Update the rule; an approval-off audit row in the same transaction when the save turns approval off on a step. */
export async function updateBulkRule(id: string, data: Json, existingActions: unknown, userId: string | null) {
  const off = data.actions !== undefined ? await newlyWithoutApproval(existingActions, data.actions) : []
  return prisma.$transaction(async (tx) => {
    const rule = await tx.automationRule.update({ where: { id }, data: data as never })
    if (off.length > 0) await tx.auditLog.create({ data: auditRow(rule.id, userId, off, rule.name) as never })
    return rule
  })
}
