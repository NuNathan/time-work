import { Migrations } from '@convex-dev/migrations';
import { v } from 'convex/values';
import { components, internal } from './_generated/api';
import { env, internalMutation } from './_generated/server';
import type { DataModel } from './_generated/dataModel';
import type { SyncData } from './schema';
import { profileProblem } from '../packages/core/src/profile';
import { encryptSecret, isEncryptedSecret } from '../packages/core/src/two-factor';
import { sharedDuplicates } from '../packages/core/src/budget';
import { budgetOf, listMembers } from './access';
import { findRecord, writeRecord } from './records';
import { openFor, type PayRuleData } from './bankData';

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
      await writeRecord(ctx, row.userId, 'extra', row.id, { ...row.data, kind: 'salary' }, {
        existing: row,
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
    const shared = await budgetOf(ctx, household._id);
    if (!shared) return;
    for (const { userId } of await listMembers(ctx, household._id)) {
      const budget = await budgetOf(ctx, userId);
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

// Pay entries made from before-tax deposits (tips, other pay, untaxed pay)
// used to follow their workplace, so at a take-home workplace they were left
// out of the tax estimate. They now say they're before tax. Edits the person
// made to them are kept.
export const bankEntryTax = migrations.define({
  table: 'payRules',
  migrateOne: async (ctx, row) => {
    const rule = await openFor<PayRuleData>(row.userId, row.data);
    if (rule.afterTax || rule.kind === 'track') return;
    const imports = await ctx.db
      .query('bankImports')
      .withIndex('by_rule', (q) => q.eq('rule', row._id))
      .take(2000);
    for (const i of imports) {
      const entry = await findRecord(ctx, row.userId, 'extra', i.extraId);
      const data = entry?.data as SyncData['extra'] | null | undefined;
      if (!entry || !data || data.takeHome !== undefined) continue;
      await writeRecord(ctx, row.userId, 'extra', i.extraId, { ...data, takeHome: false }, {
        existing: entry,
      });
    }
  },
});

// Transactions are now saved with the bank's own description and Plaid's
// counterparties, which name the store for cards that don't otherwise
// (Wealthsimple's prepaid Visa reads "Prepaid"). Plaid only sends those for
// transactions it sends again, so each bank syncs its history from the start.
// Saved transactions are updated in place, keeping the categories chosen.
export const resyncTransactions = migrations.define({
  table: 'plaidItems',
  migrateOne: async (ctx, item) => {
    await ctx.scheduler.runAfter(0, internal.plaid.syncItem, { item: item._id });
    return { cursor: undefined };
  },
});
