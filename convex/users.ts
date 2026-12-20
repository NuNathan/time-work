import { internalMutation, query, mutation } from './_generated/server';
import { components } from './_generated/api';
import { v, ConvexError } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { province } from './schema';
import { profileProblem } from '../packages/core/src/profile';

export const createUser = internalMutation({
  args: { method: v.object({ name: v.literal('usernamePassword'), profile: v.object({}) }) },
  returns: v.id('users'),
  handler: async (ctx) => ctx.db.insert('users', { fullName: 'Member', province: 'AB' }),
});

// Required by the sign-in method in auth.ts, which only signs in existing
// accounts. Accounts are created by auth:signUp.
export const refuseSignUp = internalMutation({
  args: { method: v.object({ name: v.literal('passwordAndCode'), profile: v.object({}) }) },
  returns: v.id('users'),
  handler: async () => {
    throw new Error('Sign-in with a code cannot create accounts.');
  },
});

export const me = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({ id: v.id('users'), email: v.string(), fullName: v.string(), province }),
  ),
  handler: async (ctx) => {
    const id = await getAuthUserId(ctx);
    if (!id) return null;
    const profile = await ctx.db.get('users', id);
    if (!profile) return null;
    const email = await ctx.runQuery(components.authUsername.public.getUsername, { userId: id });
    return { id, email: email ?? '', fullName: profile.fullName, province: profile.province };
  },
});

export const updateProfile = mutation({
  args: { fullName: v.string(), province },
  returns: v.null(),
  handler: async (ctx, args) => {
    const id = await getAuthUserId(ctx);
    if (!id) throw new ConvexError('Sign in first.');
    const email = await ctx.runQuery(components.authUsername.public.getUsername, { userId: id });
    const error = profileProblem(email ?? '', args.fullName, args.province);
    if (error) throw new ConvexError(error);
    await ctx.db.patch('users', id, { ...args, fullName: args.fullName.trim() });
    return null;
  },
});
