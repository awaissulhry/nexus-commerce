/**
 * owr-s5-f4 (look18 N11; P ui.js:105 basketCard `basketTeamBadges`, P teams.js:41 teamsOfBasket) — the team marks a board card draws: EVERY
 * team the basket is with (the server's `teams`: a split basket its own team, a basket of two teams together both, in charge first). An
 * older answer without `teams`: its one `team`. The floor's Board and the office's Baskets board read this ONE rule.
 */
export function basketTeamsOf<Team extends { readonly id: string }>(card: { readonly team?: Team | null | undefined; readonly teams?: readonly Team[] | null | undefined }): readonly Team[] {
  if (card.teams && card.teams.length > 0) return card.teams
  return card.team ? [card.team] : []
}
