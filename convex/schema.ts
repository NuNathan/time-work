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
  // Pay here is recorded after tax, so it isn't taxed again.
  takeHome: v.optional(v.boolean()),
  // Pay here counts only from bank deposits; logged work is kept as a record.
  payFrom: v.optional(v.literal('bank')),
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
  // Start times of deleted sessions, so merging with another device's copy
  // doesn't bring them back. See mergeTask in packages/core/src/sync.ts.
  deletedLogs: v.optional(v.array(v.number())),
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
  // After tax or not, for this entry alone. Missing follows the workplace.
  takeHome: v.optional(v.boolean()),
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
  // Lines with the same group show together under it, like Streaming.
  group: v.optional(v.string()),
  // A personal saving line: the person's own bank account the money goes into.
  account: v.optional(v.id('bankAccounts')),
  // The bank categories this line counts, like Internet but not Phone. Without
  // it, the line counts the categories its name suggests. See lineCategories
  // in packages/core/src/bank.ts.
  matches: v.optional(v.array(v.string())),
});
const budgetOwner = v.union(v.id('users'), v.id('households'));

export default defineSchema({
  users: defineTable({
    fullName: v.string(),
    province,
    // Sealed YYYY-MM: when the person plans to retire.
    retireOn: v.optional(v.string()),
    // Set to true in the dashboard to let this person connect banks. Off by
    // default. Turning it off stops new connections; banks already connected
    // keep syncing until the person removes them.
    canLinkBanks: v.optional(v.boolean()),
  }),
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
    code: v.string(), // Invite code. Anyone with it can ask to join.
  }).index('by_code', ['code']),
  // Someone who entered a household's invite code and waits for its owner to
  // let them in. A person has at most one request at a time.
  joinRequests: defineTable({ householdId: v.id('households'), userId: v.id('users') })
    .index('by_household', ['householdId'])
    .index('by_user', ['userId']),
  // A person belongs to at most one household. Only the household's owner can
  // add someone, by approving their join request.
  members: defineTable({ householdId: v.id('households'), userId: v.id('users') })
    .index('by_user', ['userId'])
    .index('by_household', ['householdId']),
  budgets: defineTable({
    owner: budgetOwner,
    income: budgetIncome,
    categories: v.array(budgetCategory),
    // Counts changes to a household budget, so an edit started before
    // someone else's change can't overwrite it.
    version: v.optional(v.number()),
  }).index('by_owner', ['owner']),
  // Who is editing a household's shared costs. Others can't change them until
  // `until` passes; the editor's page renews it while their edits are open.
  budgetLocks: defineTable({
    householdId: v.id('households'),
    userId: v.id('users'),
    until: v.number(),
  }).index('by_household', ['householdId']),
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
    // The blind index of the bank transaction it was recorded from, so it
    // isn't offered again.
    bankKey: v.optional(v.string()),
  }).index('by_owner_month', ['owner', 'month']),
  // Bank connections through Plaid. See convex/bank.ts. Every value a bank
  // sends is sealed with BANK_DATA_KEY (packages/core/src/vault.ts) before it
  // is stored, and Plaid's own identifiers are kept only as blind indexes.
  // Plaintext here is limited to our own ids, dates and on/off settings.
  //
  // What a person lets Timework read from their banks. Pay and household
  // matching read transactions, so they need transactions on.
  bankSettings: defineTable({
    userId: v.id('users'),
    balances: v.boolean(),
    transactions: v.boolean(),
    pay: v.boolean(),
    household: v.boolean(), // Share transfers to and from other members, to match them
    dismissed: v.optional(v.string()), // Sealed list of suggestions they hid
    // Sealed CategoryRules (packages/core/src/bank.ts): the budget categories
    // they chose for payees, like Costco as Groceries, and single transactions.
    categories: v.optional(v.string()),
    // YYYY-MM-DD: deposits up to this day were checked against pay rules.
    // Later imports start a little before it. Cleared to check everything again.
    payScanned: v.optional(v.string()),
  }).index('by_user', ['userId']),
  // A bank login. `itemId` is Plaid's id for it, which webhooks name. It is not
  // secret: it is useless without the access token and our Plaid keys.
  plaidItems: defineTable({
    userId: v.id('users'),
    itemId: v.string(),
    token: v.string(), // Sealed access token
    institution: v.string(), // Sealed { name, id }
    cursor: v.optional(v.string()), // Sealed transactions sync cursor
    status: v.union(v.literal('ok'), v.literal('relink'), v.literal('error')),
    syncedAt: v.optional(v.number()),
    // One sync at a time per bank. `syncing` is when the running sync's claim
    // lapses (in case it crashed). `again` asks for one more sync after it,
    // with the lowest history-retry attempt that was asked for.
    syncing: v.optional(v.number()),
    again: v.optional(v.number()),
    // The bank doesn't report loan and card terms, so they aren't asked for.
    noTerms: v.optional(v.boolean()),
  })
    .index('by_user', ['userId'])
    .index('by_item', ['itemId']),
  bankAccounts: defineTable({
    userId: v.id('users'),
    item: v.id('plaidItems'),
    key: v.string(), // Blind index of Plaid's account id
    info: v.string(), // Sealed { name, officialName, mask, type, subtype }
    balance: v.optional(v.string()), // Sealed { current, available, limit, currency }
    balanceAt: v.optional(v.number()),
    // Sealed { rate, minimum, nextDue, lastPayment } as the bank reports them
    // for loans and cards (Plaid Liabilities). Kept only while balances are on.
    terms: v.optional(v.string()),
    // Sealed { rate, monthly, retirement }: the yearly interest rate and the
    // monthly payment or contribution the person set for the Savings and
    // loans page, and whether the account counts toward retirement.
    plan: v.optional(v.string()),
  })
    .index('by_user', ['userId'])
    .index('by_item', ['item'])
    .index('by_user_key', ['userId', 'key']),
  bankTransactions: defineTable({
    userId: v.id('users'),
    account: v.id('bankAccounts'),
    key: v.string(), // Blind index of Plaid's transaction id
    day: v.string(), // YYYY-MM-DD, for finding a month's transactions
    data: v.string(), // Sealed amount, description, merchant, category and more
  })
    .index('by_user_day', ['userId', 'day'])
    .index('by_user_key', ['userId', 'key'])
    .index('by_account', ['account']),
  // Deposits that count as pay at a workplace. `data` is sealed, since it
  // names the payer: { match, accountId, workplaceId, kind, afterTax, from }.
  payRules: defineTable({ userId: v.id('users'), data: v.string() }).index('by_user', ['userId']),
  // A pay entry made from a deposit, so it is made once, and not again after
  // the person deletes or edits it. `extraId` is the entry in the extra table.
  // `transaction` is the transaction's blind index, which stays the same if
  // its row is deleted and fetched again.
  bankImports: defineTable({
    userId: v.id('users'),
    transaction: v.string(),
    rule: v.id('payRules'),
    extraId: v.string(),
  })
    .index('by_user_transaction', ['userId', 'transaction'])
    .index('by_rule', ['rule']),
  // A savings target for a person or a household. Its progress is the sum of
  // the linked accounts' balances, or `saved` when none are linked. Only an
  // account's owner can link it, and a household goal then shows its balance
  // to the household.
  savingsGoals: defineTable({
    owner: budgetOwner,
    createdBy: v.id('users'),
    name: v.string(),
    target: v.number(),
    targetDay: v.optional(v.string()), // YYYY-MM-DD
    monthly: v.optional(v.number()), // Used when there's no target day
    accounts: v.array(v.id('bankAccounts')),
    saved: v.number(), // Entered by hand, when no account is linked
    startSaved: v.number(),
    startDay: v.string(),
  }).index('by_owner', ['owner']),
  // How a household's members are related for tax: couples file as a couple
  // for benefits and credits, roommates file on their own.
  householdTax: defineTable({
    householdId: v.id('households'),
    pairs: v.array(
      v.object({
        a: v.id('users'),
        b: v.id('users'),
        kind: v.union(
          v.literal('married'),
          v.literal('commonLaw'),
          v.literal('roommates'),
          v.literal('family'),
        ),
        since: v.optional(v.string()), // YYYY-MM
      }),
    ),
    children: v.number(), // Under 18, living in the household
  }).index('by_household', ['householdId']),
  workplaces: synced('workplaces'),
  tasks: synced('tasks'),
  hours: synced('hours'),
  extra: synced('extra'),
});
