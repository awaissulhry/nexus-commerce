/**
 * A campaign can be in one hourly plan only: a save that names one of another plan moves it here. The page says which ones
 * before the save. Pure.
 */
export interface Membership { groupId: string; groupName: string }
export type MembershipMap = Record<string, Membership>
export interface ScheduleConflict { campaignId: string; groupId: string; groupName: string }

/**
 * Campaigns in the selection that are currently held by a DIFFERENT group than the one being edited.
 * A campaign already in THIS group (currentGroupId) is not a conflict — it's staying put.
 */
export function detectScheduleConflicts(
  selectedCampaignIds: string[],
  memberships: MembershipMap,
  currentGroupId?: string,
): ScheduleConflict[] {
  const out: ScheduleConflict[] = []
  const seen = new Set<string>()
  for (const id of selectedCampaignIds) {
    if (seen.has(id)) continue
    seen.add(id)
    const m = memberships[id]
    if (m && m.groupId && m.groupId !== currentGroupId) {
      out.push({ campaignId: id, groupId: m.groupId, groupName: m.groupName })
    }
  }
  return out
}
