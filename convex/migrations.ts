import { Migrations } from '@convex-dev/migrations';
import { v } from 'convex/values';
import { components } from './_generated/api';
import { env, internalMutation } from './_generated/server';
import type { DataModel } from './_generated/dataModel';
import { profileProblem } from '../packages/core/src/profile';
import { encryptSecret, isEncryptedSecret } from '../packages/core/src/two-factor';
import { sharedDuplicates } from '../packages/core/src/budget';

const migrations = new Migrations<DataModel>(components.migrations);

// Pass the owner's details on the CLI so no personal data is stored in source.
export const assignProfile = internalMutation({
  args: { previousLogin: v.string(), email: v.string(), fullName: v.string() },
  returns: v.null(),
  handler: async (ctx, { previousLogin, email, fullName }) => {
    const auth = components.authUsername.public;
    const problem = profileProblem(email, fullName, 'AB');
    if (problem) throw Error(problem);
    const raw = await ctx.runQuery(auth.getUserIdByUsername, { username: previousLogin });
    const id = raw && ctx.db.normalizeId('users', raw);
    if (!id) throw Error('Original account not found.');
    const result = await ctx.runMutation(auth.setUsername, {
      userId: id,
      username: email.trim().toLowerCase(),
    });
    if (!result.success) throw Error(result.userError.error);
    await ctx.db.patch('users', id, { fullName: fullName.trim(), province: 'AB' });
    return null;
  },
});

// Only the previously generated development fixtures get placeholder addresses.
export const sampleProfiles = migrations.define({
  table: 'users',
  migrateOne: async (ctx, user) => {
    if (user.fullName && user.province) return;
    const auth = components.authUsername.public;
    const login = await ctx.runQuery(auth.getUsername, { userId: user._id });
    if (!login || !(login === 'JamieSample' || /^e2e-test-wp-[a-z0-9]+$/.test(login)))
      throw Error('Assign a profile to each real account first.');
    const result = await ctx.runMutation(auth.setUsername, {
      userId: user._id,
      username: login.toLowerCase() + '@example.invalid',
    });
    if (!result.success) throw Error(result.userError.error);
    return {
      province: 'AB' as const,
      fullName: login === 'JamieSample' ? 'Jamie Sample' : 'Test ' + login.slice(-6),
    };
  },
});

export const officePay = migrations.define({
  table: 'extra',
  migrateOne: async (ctx, row) => {
    if (
      row.id.startsWith('sample-2026-fall-office-') &&
      row.data?.kind === 'other' &&
      row.data.note === 'Biweekly paycheque'
    ) {
      await ctx.db.patch('extra', row._id, {
        data: { ...row.data, kind: 'salary' },
        editedAt: Date.now(),
        updatedAt: ctx.db.vars.commitTs,
      });
    }
  },
});

// Encrypts authenticator keys stored before TWO_FACTOR_KEY existed.
export const encryptTwoFactorSecrets = migrations.define({
  table: 'twoFactor',
  migrateOne: async (_ctx, row) => {
    if (isEncryptedSecret(row.secret)) return;
    return { secret: await encryptSecret(row.secret, env.TWO_FACTOR_KEY, row.userId) };
  },
});

// A personal budget is for costs outside the household. Budgets made before
// shared costs had splits often list the same items in both, which counts
// them twice. This removes each member's personal categories that repeat a
// household cost by name, with the personal spending recorded against them:
// that spending repeats the household's, and the member's part of it now shows
// as their household share.
export const removeSharedDuplicates = migrations.define({
  table: 'households',
  migrateOne: async (ctx, household) => {
    const shared = await ctx.db
      .query('budgets')
      .withIndex('by_owner', (q) => q.eq('owner', household._id))
      .unique();
    if (!shared) return;
    const members = await ctx.db
      .query('members')
      .withIndex('by_household', (q) => q.eq('householdId', household._id))
      .take(12);
    for (const { userId } of members) {
      const budget = await ctx.db
        .query('budgets')
        .withIndex('by_owner', (q) => q.eq('owner', userId))
        .unique();
      if (!budget) continue;
      const repeats = new Set(
        sharedDuplicates(budget.categories, shared.categories).map((c) => c.id),
      );
      if (!repeats.size) continue;
      await ctx.db.patch('budgets', budget._id, {
        categories: budget.categories.filter((c) => !repeats.has(c.id)),
      });
      const expenses = await ctx.db
        .query('expenses')
        .withIndex('by_owner_month', (q) => q.eq('owner', userId))
        .take(4000);
      for (const e of expenses)
        if (repeats.has(e.categoryId)) await ctx.db.delete('expenses', e._id);
    }
  },
});
