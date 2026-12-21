// Who is asking, which household they're in, and what they own. Shared by the
// function files; no Convex functions are defined here.
import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import type { QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { firstName } from '../packages/core/src/profile';

export const MAX_MEMBERS = 12;

/** Whose budget or goals: the caller's own, or their household's. */
export const scope = v.union(v.literal('me'), v.literal('household'));
export type Scope = 'me' | 'household';
export type Owner = Id<'users'> | Id<'households'>;

/** The signed-in person, or an error asking them to sign in. */
export async function requireUser(ctx: QueryCtx) {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new ConvexError('Sign in first.');
  return userId;
}

export function membership(ctx: QueryCtx, userId: Id<'users'>) {
  return ctx.db
    .query('members')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .unique();
}

/** The caller's membership, or an error asking them to join a household. */
export async function requireMembership(ctx: QueryCtx, userId: Id<'users'>) {
  const member = await membership(ctx, userId);
  if (!member) throw new ConvexError('Join or create a household first.');
  return member;
}

/** True when `other` is the caller or shares the caller's household. */
export async function canView(ctx: QueryCtx, userId: Id<'users'>, other: Id<'users'>) {
  if (userId === other) return true;
  const [mine, theirs] = await Promise.all([membership(ctx, userId), membership(ctx, other)]);
  return !!mine && !!theirs && mine.householdId === theirs.householdId;
}

export function listMembers(ctx: QueryCtx, householdId: Id<'households'>) {
  return ctx.db
    .query('members')
    .withIndex('by_household', (q) => q.eq('householdId', householdId))
    .take(MAX_MEMBERS);
}

export async function memberIds(ctx: QueryCtx, householdId: Id<'households'>) {
  return new Set<string>((await listMembers(ctx, householdId)).map((r) => r.userId));
}

/** The owner id for a scope: the caller, or their household. */
export async function ownerFor(ctx: QueryCtx, userId: Id<'users'>, which: Scope): Promise<Owner> {
  if (which === 'me') return userId;
  return (await requireMembership(ctx, userId)).householdId;
}

/** A person's or household's budget, if they have one. */
export function budgetOf(ctx: QueryCtx, owner: Owner) {
  return ctx.db
    .query('budgets')
    .withIndex('by_owner', (q) => q.eq('owner', owner))
    .unique();
}

/** A person's first name, for short labels. */
export async function firstNameOf(ctx: QueryCtx, userId: Id<'users'>, fallback = 'Someone') {
  return firstName((await ctx.db.get('users', userId))?.fullName ?? fallback);
}

export const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A dollar amount from 0 to `max`, rounded to cents. */
export function checkAmount(amount: number, what: string, max: number) {
  if (!Number.isFinite(amount) || amount < 0 || amount > max)
    throw new ConvexError(`Enter a ${what} between $0 and $${max.toLocaleString('en-US')}.`);
  return Math.round(amount * 100) / 100;
}
