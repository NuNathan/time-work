import { defineSchema, defineTable } from 'convex/server';
import { v, type Infer } from 'convex/values';

// The account is the source of truth for the phone app and the website. Phones
// hold edits they couldn't send yet and sync records here. `id` is the app's own record ID. `data: null` marks a deleted record,
// so other devices learn about the deletion. `editedAt` is the device time of
// the edit and decides which of two conflicting edits wins. `updatedAt` is the
// commit timestamp that devices use as a cursor to fetch only what changed.

export const province = v.union(
  ...(['AB', 'BC', 'MB', 'NB', 'NL', 'NT', 'NS', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'] as const).map(
    (code) => v.literal(code),
  ),
);

const rate = v.union(v.number(), v.null());

export const workplaceData = v.object({
  name: v.string(),
  color: v.string(),
  hourlyRate: rate,
  weeklyHours: v.optional(v.union(v.number(), v.null())),
  tips: v.optional(v.union(v.literal('direct'), v.literal('payroll'), v.null())),
  employment: v.optional(v.union(v.literal('employee'), v.literal('self'), v.literal('noEi'))),
  archived: v.optional(v.boolean()),
  createdAt: v.number(),
});

export const taskData = v.object({
  workplaceId: v.string(),
  kind: v.optional(v.union(v.literal('task'), v.literal('shift'))),
  name: v.string(),
  hourlyRate: rate,
  createdAt: v.number(),
  endedAt: v.union(v.number(), v.null()),
  timeLogs: v.array(
    v.object({
      startedAt: v.number(),
      stoppedAt: v.union(v.number(), v.null()),
      manual: v.optional(v.boolean()),
      hourlyRate: v.optional(rate),
    }),
  ),
});

export const hoursData = v.object({
  workplaceId: v.string(),
  period: v.union(v.literal('day'), v.literal('week')),
  day: v.string(),
  hours: v.number(),
  hourlyRate: rate,
});

export const extraData = v.object({
  workplaceId: v.string(),
  kind: v.union(v.literal('tips'), v.literal('bonus'), v.literal('salary'), v.literal('other')),
  day: v.string(),
  amount: v.number(),
  direct: v.boolean(),
  note: v.optional(v.string()),
});

export const tables = {
  workplaces: workplaceData,
  tasks: taskData,
  hours: hoursData,
  extra: extraData,
};
export type SyncTable = keyof typeof tables;
export const syncTables = Object.keys(tables) as SyncTable[];
export type SyncData = { [T in SyncTable]: Infer<(typeof tables)[T]> };

function synced<T extends SyncTable>(table: T) {
  return defineTable({
    userId: v.id('users'),
    id: v.string(),
    editedAt: v.number(),
    data: v.union(tables[table], v.null()),
    updatedAt: v.commitTs(),
  })
    .index('by_user_record', ['userId', 'id'])
    .index('by_user_updated', ['userId', 'updatedAt']);
}

// Budgets belong to a person or to a household. Amounts are per month. A
// household budget lists shared costs; its income is each member's own
// take-home, so its saved income is unused.
export const budgetIncome = v.union(
  v.object({ source: v.literal('tracked') }), // Estimated from logged work
  v.object({ source: v.literal('manual'), gross: v.number(), taxes: v.number() }),
);
// How a household item is shared between members (see packages/core/src/budget.ts).
// Personal budget items have no split. Custom percents are whole numbers that
// add up to 100.
export const budgetSplit = v.union(
  v.object({ mode: v.literal('equal') }),
  v.object({ mode: v.literal('income') }),
  v.object({
    mode: v.literal('custom'),
    shares: v.array(v.object({ userId: v.id('users'), percent: v.number() })),
  }),
);
export const budgetCategory = v.object({
  id: v.string(),
  name: v.string(),
  amount: v.number(),
  kind: v.union(v.literal('spending'), v.literal('saving')),
  split: v.optional(budgetSplit),
});
const budgetOwner = v.union(v.id('users'), v.id('households'));

export default defineSchema({
  users: defineTable({ fullName: v.string(), province }),
  // Two-step verification. `secret` is the authenticator app's shared key,
  // encrypted with the TWO_FACTOR_KEY environment variable (see
  // encryptSecret in packages/core/src/two-factor.ts). `enabled` stays false until the person confirms setup with a
  // code. `lastStep` is the time step of the last accepted code, so a code
  // can't be used twice.
  twoFactor: defineTable({
    userId: v.id('users'),
    secret: v.string(),
    enabled: v.boolean(),
    lastStep: v.optional(v.number()),
  }).index('by_user', ['userId']),
  // Unused recovery codes as SHA-256 hashes. A code is deleted when used.
  recoveryCodes: defineTable({
    userId: v.id('users'),
    hash: v.string(),
  }).index('by_user_hash', ['userId', 'hash']),
  // A sign-in that passed the password and waits for a code. `hash` is the
  // SHA-256 of the token the client holds. At most one per person.
  signInChallenges: defineTable({
    userId: v.id('users'),
    hash: v.string(),
    expiresAt: v.number(),
  })
    .index('by_hash', ['hash'])
    .index('by_user', ['userId']),
  households: defineTable({
    name: v.string(),
    owner: v.id('users'),
    code: v.string(), // Invite code. Anyone with it can join.
  }).index('by_code', ['code']),
  // A person belongs to at most one household.
  members: defineTable({ householdId: v.id('households'), userId: v.id('users') })
    .index('by_user', ['userId'])
    .index('by_household', ['householdId']),
  budgets: defineTable({
    owner: budgetOwner,
    income: budgetIncome,
    categories: v.array(budgetCategory),
  }).index('by_owner', ['owner']),
  expenses: defineTable({
    owner: budgetOwner,
    month: v.string(), // YYYY-MM
    day: v.string(), // YYYY-MM-DD
    categoryId: v.string(),
    amount: v.number(),
    note: v.optional(v.string()),
    addedBy: v.id('users'),
    // Who paid a household expense, for settling up. Defaults to addedBy.
    paidBy: v.optional(v.id('users')),
  }).index('by_owner_month', ['owner', 'month']),
  workplaces: synced('workplaces'),
  tasks: synced('tasks'),
  hours: synced('hours'),
  extra: synced('extra'),
});
