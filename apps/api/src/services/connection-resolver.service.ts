/**
 * MAP.3 — the connection resolver.
 *
 * One function decides which marketplace account a piece of work belongs to, and
 * it is **fail-closed**: when more than one account is active for a channel and
 * the caller has not said which one it means, it throws. It never picks.
 *
 * That rule is the whole point of the phase. The 60 sites this replaces all did
 * some variant of:
 *
 *     prisma.channelConnection.findFirst({
 *       where: { channelType: 'EBAY', isActive: true },
 *       orderBy: { updatedAt: 'desc' },
 *     })
 *
 * `orderBy: updatedAt desc` silently selects **the most recently touched account**.
 * With one account that is correct by accident. With two it is a coin flip that
 * lands a push in the wrong store, and — because `AdTarget.updatedAt`-style sync
 * heartbeats bump rows constantly (`reference_updatedat_is_a_sync_heartbeat`) —
 * the coin is not even weighted the way the author imagined. Ambiguity has to be a
 * loud, early failure instead of a quiet mis-push.
 *
 * While exactly one account is active per channel — today's state, and every state
 * until MAP.4 — every scope form returns that one row, so converting a call site
 * is behaviour-preserving and can be verified on prod before a second account
 * exists for anything to go wrong on.
 *
 * ── Another business's account is never chosen for you (2026-09-28) ─────────────
 * A business can SEE an account another business shares with it (BP.S3,
 * `nexus_workspace_grant_read`). "The channel's account" and "the channel's
 * primary" mean this business's OWN: a shared account is used only when the caller
 * names it (or derives it from a row that names it). Before this, a business with
 * its own primary and a shared one saw two primaries — every primary lookup threw
 * AmbiguousConnectionError — and a business whose only primary was a shared one
 * got the other business's account (docs/2026-09-28-sharing-review-and-plan.md §11).
 *
 * ── Channel-agnostic by requirement ───────────────────────────────────────────
 * Per the operator's decision 1 (2026-08-19), nothing here hard-codes a channel.
 * `channel` is always a parameter. Adding Amazon multi-account later must cost one
 * connect flow and no changes to this file.
 */

import type { ChannelConnection, Prisma } from "@prisma/client";
import prisma from "../db.js";
import { workspaceIdForQuery, WorkspaceError } from "../lib/workspace-context.js";

/**
 * CX.1 — the resolver never returns credentials. Every column EXCEPT the token
 * material is selected; a caller that needs a bearer asks the token service
 * (`services/cx/token.service.ts`) with the connection id. `tsc` is the audit:
 * a site that read `.accessToken` off a resolver row no longer compiles.
 */
export const CONNECTION_PUBLIC_SELECT = {
  id: true, channelType: true, marketplace: true, managedBy: true, displayName: true,
  ebayDevId: true, ebayAppId: true, ebaySignInName: true, ebayStoreName: true, ebayStoreFrontUrl: true,
  tokenExpiresAt: true, ebayTokenExpiresAt: true,
  isActive: true, lastSyncAt: true, lastSyncStatus: true, lastSyncError: true,
  accountLabel: true, accountColor: true, isPrimary: true, sortOrder: true, externalAccountId: true,
  connectionMetadata: true, createdAt: true, updatedAt: true,
  authStatus: true, region: true, credentialsKeyId: true, grantedScopes: true,
  accessTokenExpiresAt: true, refreshTokenExpiresAt: true,
  lastRefreshAt: true, lastHeartbeatAt: true, lastInboundAt: true, lastOutboundAt: true,
  lastErrorAt: true, lastError: true, consecutiveFailures: true, identity: true, apiVersion: true,
  workspaceId: true,
} satisfies Prisma.ChannelConnectionSelect;

/**
 * Whether an account belongs to the business the work runs in. A row read without its
 * `workspaceId` (a caller's own select, a test fixture) counts as its own: only a row
 * that says it is another business's is kept from an implicit choice.
 */
export function isOwnConnection(row: { workspaceId?: string | null }): boolean {
  if (row.workspaceId === undefined || row.workspaceId === null) return true;
  try {
    return row.workspaceId === workspaceIdForQuery();
  } catch {
    // No business context: the rows could not have been read under one either.
    return true;
  }
}

/**
 * The lock for a reader of orders, buyers, returns, messages, reviews or money: those belong to the business that OWNS the
 * account. A business that borrows it ("may publish") sees the account and gets its key, for its own offers only. Call it before
 * anything is read, so a new caller that takes "every active account" cannot bring the owner's data into the borrower.
 */
export function requireOwnAccount(row: { workspaceId?: string | null }, what: string): void {
  if (isOwnConnection(row)) return;
  throw new WorkspaceError("account_not_owned", `This account belongs to another business, and only that business reads its ${what}. Nothing was read.`, 403);
}

/** A connection row without credentials — what every caller outside the token service sees. */
export type ConnectionRow = Prisma.ChannelConnectionGetPayload<{ select: typeof CONNECTION_PUBLIC_SELECT }>;

/** Thrown when the scope does not identify one account and more than one is live. */
export class AmbiguousConnectionError extends Error {
  readonly code = "AMBIGUOUS_CONNECTION";
  readonly statusCode = 409;
  constructor(
    readonly channel: string,
    readonly candidateIds: string[],
    hint?: string,
  ) {
    super(
      `Ambiguous ${channel} connection: ${candidateIds.length} accounts are active and the caller did not name one. ` +
        `Pass an explicit scope (accountId, listingId, itemId, orderId, or { channel, primary: true }).` +
        (hint ? ` ${hint}` : ""),
    );
    this.name = "AmbiguousConnectionError";
  }
}

/** Thrown when nothing matches the scope at all. */
export class NoConnectionError extends Error {
  readonly code = "NO_CONNECTION";
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "NoConnectionError";
  }
}

/**
 * How a caller says which account it means.
 *
 * The forms fall into three groups:
 *   • NAMED     — the caller already holds the id.
 *   • DERIVED   — the account is recoverable from a row the caller holds
 *                 (a listing, an eBay ItemID, an order). Preferred: it cannot
 *                 drift, because it reads the same attribution MAP.2a backfilled.
 *   • DECLARED  — `{ channel, primary: true }`. For genuinely ambient work that
 *                 has no row to derive from. It is deliberately verbose and
 *                 greppable: it states "the primary account for this channel",
 *                 which is a claim someone can audit, rather than "whichever row
 *                 findFirst returned", which is not.
 */
export type ConnectionScope =
  /** NAMED — the connection id itself. */
  | { accountId: string }
  /** DERIVED — a ChannelListing row. */
  | { listingId: string }
  /** DERIVED — a VariantChannelListing row. */
  | { variantListingId: string }
  /** DERIVED — an eBay ItemID, via SharedListingMembership. */
  | { itemId: string; marketplace?: string }
  /** DERIVED — an Order (our id, or the marketplace's). */
  | { orderId: string }
  | { channel: string; channelOrderId: string }
  /** DECLARED — the channel's primary account, stated on purpose. */
  | { channel: string; primary: true };

function isPrimaryScope(s: ConnectionScope): s is { channel: string; primary: true } {
  return "primary" in s && s.primary === true;
}

/**
 * The decision, as a pure function — no database, so it is directly testable.
 *
 * `candidates` is the set of ACTIVE connections that could serve the scope.
 * Returns the one to use, or throws. Exported for tests and for callers that have
 * already loaded their candidates (a job iterating accounts, say).
 */
export function chooseConnection<T extends Pick<ChannelConnection, "id" | "channelType" | "isActive" | "isPrimary"> & { workspaceId?: string | null }>(
  candidates: T[],
  opts: { channel: string; wantPrimary?: boolean; hint?: string },
): T {
  const live = candidates.filter((c) => c.isActive && c.channelType === opts.channel);
  // Only this business's own accounts are chosen for a caller that did not name one.
  const active = live.filter(isOwnConnection);

  if (active.length === 0) {
    const shared = live.length;
    throw new NoConnectionError(
      `No active ${opts.channel} connection.` +
        (shared ? ` ${shared === 1 ? "The account" : `${shared} accounts`} another business shares with this one can be used only when chosen by name.` : "") +
        (opts.hint ? ` ${opts.hint}` : ""),
    );
  }
  if (active.length === 1) return active[0]!;

  // More than one account is live. Only an explicit request for the primary is
  // allowed to proceed — and only if exactly one row claims to be primary, which
  // ChannelConnection_channelType_primary_key enforces at the database.
  if (opts.wantPrimary) {
    const primaries = active.filter((c) => c.isPrimary);
    if (primaries.length === 1) return primaries[0]!;
    throw new AmbiguousConnectionError(
      opts.channel,
      active.map((c) => c.id),
      primaries.length === 0
        ? "No account is marked primary for this channel."
        : `${primaries.length} accounts claim to be primary.`,
    );
  }

  throw new AmbiguousConnectionError(opts.channel, active.map((c) => c.id), opts.hint);
}

/**
 * Every active connection, optionally restricted to a channel, in the operator's own order.
 * `db` lets a writer read inside its own transaction (`ensureDraftListings`): a second connection
 * opened mid-transaction does not see the transaction's rows and can wait on a full pool.
 */
export async function listActiveConnections(
  channel?: string,
  db: Pick<Prisma.TransactionClient, "channelConnection"> = prisma,
): Promise<ConnectionRow[]> {
  const rows = await db.channelConnection.findMany({
    where: { ...(channel ? { channelType: channel } : {}), isActive: true },
    orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
    select: CONNECTION_PUBLIC_SELECT,
  });
  // This business's own accounts first (primary first), then any another business shares with it: "account 1" is
  // always this business's primary. A stable sort keeps the operator's order inside each part.
  return rows.map((row, i) => ({ row, i, own: isOwnConnection(row) }))
    .sort((a, b) => Number(b.own) - Number(a.own) || a.i - b.i)
    .map(({ row }) => row);
}

async function byId(id: string, whatFor: string): Promise<ConnectionRow> {
  const row = await prisma.channelConnection.findUnique({ where: { id }, select: CONNECTION_PUBLIC_SELECT });
  if (!row) throw new NoConnectionError(`ChannelConnection ${id} not found (${whatFor}).`);
  if (!row.isActive) {
    throw new NoConnectionError(
      `ChannelConnection ${id} is not active (${whatFor}). Reconnect the account before using it.`,
    );
  }
  return row;
}

/**
 * Resolve the connection a scope names.
 *
 * Derived forms read the attribution MAP.2a backfilled, so they answer with the
 * account that actually owns the row. If that attribution is missing — a row
 * written before the backfill by a path MAP.3 has not converted yet — the derived
 * form falls back to the channel's single active account, and throws the moment
 * there is more than one. That is the fail-closed rule doing its job rather than
 * a gap: an unattributed row genuinely does not know which store it belongs to.
 */
export async function resolveConnection(scope: ConnectionScope): Promise<ConnectionRow> {
  if ("accountId" in scope) return byId(scope.accountId, "explicit accountId");

  if ("listingId" in scope) {
    const row = await prisma.channelListing.findUnique({
      where: { id: scope.listingId },
      select: { channel: true, channelConnectionId: true },
    });
    if (!row) throw new NoConnectionError(`ChannelListing ${scope.listingId} not found.`);
    if (row.channelConnectionId) return byId(row.channelConnectionId, `listing ${scope.listingId}`);
    return resolveDeclared(row.channel, `ChannelListing ${scope.listingId} has no account attribution.`);
  }

  if ("variantListingId" in scope) {
    const row = await prisma.variantChannelListing.findUnique({
      where: { id: scope.variantListingId },
      select: { channel: true, channelConnectionId: true },
    });
    if (!row) throw new NoConnectionError(`VariantChannelListing ${scope.variantListingId} not found.`);
    if (row.channelConnectionId) return byId(row.channelConnectionId, `variant listing ${scope.variantListingId}`);
    if (!row.channel) throw new NoConnectionError(`VariantChannelListing ${scope.variantListingId} has no channel.`);
    return resolveDeclared(row.channel, `VariantChannelListing ${scope.variantListingId} has no account attribution.`);
  }

  if ("itemId" in scope) {
    // An eBay ItemID is globally unique, so marketplace is an optional narrowing
    // rather than part of the key.
    const row = await prisma.sharedListingMembership.findFirst({
      where: {
        itemId: scope.itemId,
        ...(scope.marketplace ? { marketplace: scope.marketplace } : {}),
      },
      select: { channelConnectionId: true },
    });
    if (!row) throw new NoConnectionError(`No SharedListingMembership for itemId ${scope.itemId}.`);
    if (row.channelConnectionId) return byId(row.channelConnectionId, `itemId ${scope.itemId}`);
    return resolveDeclared("EBAY", `Item ${scope.itemId} has no account attribution.`);
  }

  if ("orderId" in scope) {
    const row = await prisma.order.findUnique({
      where: { id: scope.orderId },
      select: { channel: true, channelConnectionId: true },
    });
    if (!row) throw new NoConnectionError(`Order ${scope.orderId} not found.`);
    if (row.channelConnectionId) return byId(row.channelConnectionId, `order ${scope.orderId}`);
    return resolveDeclared(String(row.channel), `Order ${scope.orderId} has no account attribution.`);
  }

  if ("channelOrderId" in scope) {
    const row = await prisma.order.findFirst({
      where: { channel: scope.channel as never, channelOrderId: scope.channelOrderId },
      select: { channel: true, channelConnectionId: true },
    });
    if (!row) {
      throw new NoConnectionError(
        `No ${scope.channel} order with channelOrderId ${scope.channelOrderId}.`,
      );
    }
    if (row.channelConnectionId) return byId(row.channelConnectionId, `order ${scope.channelOrderId}`);
    return resolveDeclared(scope.channel, `Order ${scope.channelOrderId} has no account attribution.`);
  }

  if (isPrimaryScope(scope)) return resolveDeclared(scope.channel);

  throw new NoConnectionError(`Unrecognised connection scope: ${JSON.stringify(scope)}`);
}

/** The channel's single active account, or its primary when several are live. */
async function resolveDeclared(channel: string, hint?: string): Promise<ConnectionRow> {
  const active = await listActiveConnections(channel);
  const chosen = chooseConnection(active, { channel, wantPrimary: true, hint });
  return active.find((c) => c.id === chosen.id)!;
}

/**
 * Resolve, or `null`.
 *
 * For the many call sites whose existing contract is to DEGRADE rather than throw
 * — "no active eBay connection" already meant `return summary` / `return 'failed'`
 * / skip the tick. Converting those to a throwing resolver would turn a graceful
 * no-op into an exception, which is a behaviour change MAP.3 has no business
 * making while it is meant to be invisible.
 *
 * ⚠ Use it only with a scope that CANNOT be ambiguous — a NAMED or DERIVED scope,
 * or `{ channel, primary: true }` (the database allows exactly one primary per
 * channel). Passing an ambiguity-capable scope here would swallow the very
 * refusal this phase exists to create, so there is no such scope form.
 */
export async function tryResolveConnection(
  scope: ConnectionScope,
): Promise<ConnectionRow | null> {
  try {
    return await resolveConnection(scope);
  } catch {
    return null;
  }
}

/**
 * The primary connection id for each of several channels, resolved in ONE query.
 *
 * For loops that upsert many rows across a small set of channels — a bulk market
 * toggle over 50 products, say. Resolving inside the loop would be N round-trips
 * for an answer that cannot change during it.
 *
 * A channel with no active connection maps to `null`, which is a legitimate value:
 * the unique indexes are declared NULLS NOT DISTINCT, so unattributed rows still
 * collide with each other exactly as they did before the account column existed.
 */
export async function primaryConnectionIds(
  channels: string[],
): Promise<Map<string, string | null>> {
  const wanted = [...new Set(channels)];
  if (wanted.length === 0) return new Map();
  const rows = await prisma.channelConnection.findMany({
    where: { channelType: { in: wanted }, isActive: true },
    orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
    select: { id: true, channelType: true, isActive: true, isPrimary: true, workspaceId: true },
  });
  const out = new Map<string, string | null>();
  for (const channel of wanted) {
    try {
      out.set(channel, chooseConnection(rows, { channel, wantPrimary: true }).id);
    } catch (error) {
      if (!(error instanceof NoConnectionError)) throw error;
      // No active account for this channel — null, not a throw. These callers are
      // writing a row, not calling the marketplace, and a DRAFT listing for a
      // channel nobody has connected yet is a legitimate thing to store.
      out.set(channel, null);
    }
  }
  return out;
}

/**
 * A channel destination for catalog work. Undefined uses the declared primary;
 * null preserves an already resolved, unattributed draft destination. A named
 * account must be active on this channel and never falls back to another store.
 */
export async function resolveChannelConnectionId(channel: string, accountId?: string | null): Promise<string | null> {
  if (accountId === null) return null;
  if (accountId !== undefined) {
    const account = await resolveConnection({ accountId });
    if (account.channelType !== channel) throw new NoConnectionError('The selected account does not belong to this channel.');
    return account.id;
  }
  return (await primaryConnectionIds([channel])).get(channel) ?? null;
}

/** Whether a validated destination can use a legacy primary-account consumer. */
export async function isPrimaryChannelConnection(channel: string, connectionId: string | null): Promise<boolean> {
  try {
    return (await primaryConnectionIds([channel])).get(channel) === connectionId;
  } catch (error) {
    if (error instanceof AmbiguousConnectionError) return false;
    throw error;
  }
}

// ── Connect-flow lookups ─────────────────────────────────────────────────────
// These do not resolve an account for WORK — they ask what the account set
// already contains, during OAuth. They live here rather than in the auth route so
// there is one place that knows how to look an account up, and so the MAP.3
// ratchet stays honest: a direct `channelConnection.findFirst` in the callback is
// indistinguishable, to the audit, from the singleton assumption being reintroduced.

/**
 * The active account for a channel with this marketplace identity, if any.
 *
 * The re-consent case: an operator reconnecting an account we already hold must
 * refresh that row, not mint a second one for the same seller.
 *
 * `ownWorkspaceId` limits the match to that business's own rows, leaving out a row
 * another business shares with it (BP.S1a read grant). GOOGLE needs it: one Google
 * login may be connected in many businesses, each on its own row (20261013b).
 */
export async function findAccountByExternalId(
  channel: string,
  externalAccountId: string,
  excludeConnectionId?: string,
  ownWorkspaceId?: string,
): Promise<ConnectionRow | null> {
  return prisma.channelConnection.findFirst({
    select: CONNECTION_PUBLIC_SELECT,
    where: {
      channelType: channel,
      isActive: true,
      externalAccountId,
      ...(excludeConnectionId ? { NOT: { id: excludeConnectionId } } : {}),
      ...(ownWorkspaceId ? { workspaceId: ownWorkspaceId } : {}),
    },
  });
}

/**
 * How many active accounts on this channel have NO marketplace identity.
 *
 * Admitting a second one would leave two accounts nobody can tell apart — which
 * `ChannelConnection_active_account_key` refuses at the database anyway. Asking
 * here lets the connect flow say so in words, before the operator has consented.
 */
export async function countUnidentifiedAccounts(channel: string): Promise<number> {
  return prisma.channelConnection.count({
    where: { channelType: channel, isActive: true, externalAccountId: null },
  });
}

/** Convenience for the many callers that only need the id to pass downstream. */
export async function resolveConnectionId(scope: ConnectionScope): Promise<string> {
  return (await resolveConnection(scope)).id;
}

/** The account switcher may include disconnected grants for an explicit reconnect action. */
export async function listManagedConnections(includeDisconnected = false): Promise<ConnectionRow[]> {
  return prisma.channelConnection.findMany({
    select: CONNECTION_PUBLIC_SELECT,
    where: { ...(includeDisconnected ? {} : { isActive: true }), OR: [{ managedBy: 'oauth' }, { managedBy: 'env' }] },
    orderBy: [{ channelType: 'asc' }, { isPrimary: 'desc' }, { sortOrder: 'asc' }, { updatedAt: 'desc' }],
  });
}

/** Resolve an active profile grant in the current workspace, rejecting ambiguous matches. */
export async function resolveConnectionForProfile(channel: string, profileId: string | null, region: string): Promise<ConnectionRow> {
  const candidates = await prisma.channelConnection.findMany({
    where: {
      channelType: channel, isActive: true, authStatus: { notIn: ['disconnected', 'revoked', 'needs_reauth'] },
      ...(profileId ? { scopes: { some: { kind: 'profile', externalId: profileId, isActive: true, region } } } : {}),
    },
    select: CONNECTION_PUBLIC_SELECT,
    take: 2,
  });
  const chosen = chooseConnection(candidates, { channel });
  return candidates.find(candidate => candidate.id === chosen.id)!;
}
