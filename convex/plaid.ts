import { ConvexError, v } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { HOUR, RateLimiter } from '@convex-dev/rate-limiter';
import { components, internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import {
  action,
  env,
  internalAction,
  internalQuery,
  type ActionCtx,
} from './_generated/server';
import {
  openFor,
  openToken,
  plaidKey,
  sealFor,
  sealToken,
  settingsValidator,
  type AccountInfo,
  type Balance,
  type Terms,
  type Institution,
  type TxnData,
} from './bankData';

// Talking to Plaid. Plaid Link runs in the browser: the person picks their
// bank and signs in there, so Timework never sees their bank password. Link
// hands back a one-time public token, which the server swaps for an access
// token. The access token is sealed before it is stored and never leaves the
// server. Plaid's REST API is called with fetch, so no "use node" is needed.
//
// Syncing reads only what the person turned on (convex/bank.ts): account
// names always, balances and transactions if allowed. Plaid tells us when
// there's something new through a signed webhook (convex/http.ts), and a cron
// syncs every few hours in case a webhook is missed.

const HOSTS = {
  sandbox: 'https://sandbox.plaid.com',
  production: 'https://production.plaid.com',
} as const;

const limiter = new RateLimiter(components.rateLimiter, {
  bankLink: { kind: 'token bucket', rate: 10, period: HOUR, capacity: 10 },
});

class PlaidError extends Error {
  constructor(
    readonly path: string,
    readonly code: string | undefined,
    readonly display: string | null | undefined,
  ) {
    super(`Plaid ${path} failed: ${code ?? 'unknown error'}`);
  }
}

// Errors that mean the person has to sign in to their bank again.
const RELINK = new Set([
  'ITEM_LOGIN_REQUIRED',
  'PENDING_EXPIRATION',
  'ACCESS_NOT_GRANTED',
  'NO_ACCOUNTS',
  'ITEM_LOCKED',
  'USER_PERMISSION_REVOKED',
  'INVALID_ACCESS_TOKEN',
]);

async function plaid<T>(path: string, body: object): Promise<T> {
  const clientId = env.PLAID_CLIENT_ID;
  const secret = env.PLAID_SECRET;
  if (!clientId || !secret) throw new ConvexError('Bank connections are not set up yet.');
  const response = await fetch(HOSTS[env.PLAID_ENV ?? 'sandbox'] + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Plaid-Version': '2020-09-14' },
    body: JSON.stringify({ client_id: clientId, secret, ...body }),
  });
  const json = (await response.json()) as T & {
    error_code?: string;
    error_message?: string;
    display_message?: string | null;
  };
  if (!response.ok) {
    // Log the code and Plaid's message, never the request, which holds secrets.
    console.error(`Plaid ${path} failed`, response.status, json.error_code, json.error_message);
    throw new PlaidError(path, json.error_code, json.display_message);
  }
  return json;
}

/** A message for the person, from a failed Plaid call. */
function userError(e: unknown): never {
  if (e instanceof PlaidError)
    throw new ConvexError(e.display ?? 'The bank connection failed. Try again in a moment.');
  throw e;
}

// getAuthUserId's types don't accept an action's ctx in Convex Auth 2.1, so
// actions ask this query, which runs as the same caller.
export const currentUser = internalQuery({
  args: {},
  returns: v.union(v.id('users'), v.null()),
  handler: async (ctx) => await getAuthUserId(ctx),
});

async function signedIn(ctx: ActionCtx): Promise<Id<'users'>> {
  const userId: Id<'users'> | null = await ctx.runQuery(internal.plaid.currentUser, {});
  if (userId === null) throw new ConvexError('Sign in first.');
  return userId;
}

export const mayLinkBanks = internalQuery({
  args: { userId: v.id('users') },
  returns: v.boolean(),
  handler: async (ctx, { userId }) => (await ctx.db.get('users', userId))?.canLinkBanks === true,
});

/** The caller, if their account is allowed to connect banks (users.canLinkBanks). */
async function bankLinker(ctx: ActionCtx): Promise<Id<'users'>> {
  const userId = await signedIn(ctx);
  if (!(await ctx.runQuery(internal.plaid.mayLinkBanks, { userId })))
    throw new ConvexError('Bank connections aren’t turned on for your account.');
  return userId;
}

async function rateLimit(ctx: ActionCtx, name: 'bankLink', userId: Id<'users'>) {
  const status = await limiter.limit(ctx, name, { key: userId });
  if (!status.ok)
    throw new ConvexError(
      `Too many tries. Try again in ${Math.ceil(status.retryAfter / 60000)} minutes.`,
    );
}

async function ownItem(ctx: ActionCtx, userId: Id<'users'>, item: Id<'plaidItems'>) {
  const row = await ctx.runQuery(internal.bankStore.item, { item });
  if (!row || row.userId !== userId) throw new ConvexError('That bank connection is gone.');
  return row;
}

/**
 * A token for opening Plaid Link, good for 4 hours. With `item`, Link opens
 * in update mode to sign in to that bank again.
 */
export const createLinkToken = action({
  args: { item: v.optional(v.id('plaidItems')) },
  returns: v.string(),
  handler: async (ctx, args) => {
    const userId = await bankLinker(ctx);
    await rateLimit(ctx, 'bankLink', userId);
    const common = {
      user: { client_user_id: userId },
      client_name: 'Timework',
      // Sandbox banks are mostly American; real Canadian banks are under CA.
      country_codes: ['CA', 'US'],
      language: 'en',
      webhook: env.CONVEX_SITE_URL + '/plaid/webhook',
    };
    try {
      if (args.item) {
        const row = await ownItem(ctx, userId, args.item);
        const token = await openToken(userId, row.itemId, row.token);
        const { link_token } = await plaid<{ link_token: string }>('/link/token/create', {
          ...common,
          access_token: token,
        });
        return link_token;
      }
      // Transactions are always requested from the bank, so turning them on
      // later needs no new sign-in. Timework reads them only while they're on.
      const { link_token } = await plaid<{ link_token: string }>('/link/token/create', {
        ...common,
        products: ['transactions'],
        // Interest rates and payments for loans and cards, where the bank has them.
        optional_products: ['liabilities'],
        transactions: { days_requested: 365 },
      });
      return link_token;
    } catch (e) {
      userError(e);
    }
  },
});

async function institutionOf(token: string): Promise<Institution> {
  try {
    const { item } = await plaid<{ item: { institution_id: string | null } }>('/item/get', {
      access_token: token,
    });
    if (!item.institution_id) return { name: 'Bank', id: null };
    const { institution } = await plaid<{ institution: { name: string } }>(
      '/institutions/get_by_id',
      { institution_id: item.institution_id, country_codes: ['CA', 'US'] },
    );
    return { name: institution.name, id: item.institution_id };
  } catch {
    return { name: 'Bank', id: null };
  }
}

async function connect(
  ctx: ActionCtx,
  userId: Id<'users'>,
  publicToken: string,
  settings: typeof settingsValidator.type,
) {
  const { access_token, item_id } = await plaid<{ access_token: string; item_id: string }>(
    '/item/public_token/exchange',
    { public_token: publicToken },
  );
  const institution = await institutionOf(access_token);
  const item: Id<'plaidItems'> = await ctx.runMutation(internal.bankStore.saveItem, {
    userId,
    itemId: item_id,
    token: await sealToken(userId, item_id, access_token),
    institution: await sealFor(userId, institution),
    settings,
  });
  await ctx.scheduler.runAfter(0, internal.plaid.syncItem, { item, attempt: 0 });
  return item;
}

/**
 * Keeps the bank login someone just made in Link, with what they chose to
 * share. Call with the public token from Link's onSuccess.
 */
export const exchangePublicToken = action({
  args: { publicToken: v.string(), settings: settingsValidator },
  returns: v.id('plaidItems'),
  handler: async (ctx, args) => {
    const userId = await bankLinker(ctx);
    try {
      return await connect(ctx, userId, args.publicToken, args.settings);
    } catch (e) {
      userError(e);
    }
  },
});

/** After signing in to a bank again in update mode. */
export const relinked = action({
  args: { item: v.id('plaidItems') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await signedIn(ctx);
    const row = await ownItem(ctx, userId, args.item);
    await ctx.runMutation(internal.bankStore.setStatus, { itemId: row.itemId, status: 'ok' });
    await ctx.scheduler.runAfter(0, internal.plaid.syncItem, { item: args.item, attempt: 0 });
    return null;
  },
});

type PlaidAccount = {
  account_id: string;
  name: string;
  official_name: string | null;
  mask: string | null;
  type: string;
  subtype: string | null;
  balances: {
    available: number | null;
    current: number | null;
    limit: number | null;
    iso_currency_code: string | null;
  };
};

type PlaidLiabilities = {
  liabilities: {
    credit:
      | {
          account_id: string | null;
          aprs: { apr_percentage: number; apr_type: string }[];
          minimum_payment_amount: number | null;
          next_payment_due_date: string | null;
          last_payment_amount: number | null;
        }[]
      | null;
    student:
      | {
          account_id: string | null;
          interest_rate_percentage: number | null;
          minimum_payment_amount: number | null;
          next_payment_due_date: string | null;
          last_payment_amount: number | null;
        }[]
      | null;
    mortgage:
      | {
          account_id: string | null;
          interest_rate: { percentage: number | null } | null;
          next_monthly_payment: number | null;
          next_payment_due_date: string | null;
          last_payment_amount: number | null;
        }[]
      | null;
  };
};

// Plaid's answers when a bank or login can't report loan and card terms.
const NO_TERMS = new Set([
  'PRODUCTS_NOT_SUPPORTED',
  'NO_LIABILITY_ACCOUNTS',
  'ADDITIONAL_CONSENT_REQUIRED',
  'PRODUCT_NOT_ENABLED',
  'INVALID_PRODUCT',
  'PRODUCT_NOT_READY',
]);

/**
 * Interest rates, payments and due dates for loans and cards, by Plaid
 * account id, as the bank reports them. Savings and investment rates aren't
 * reported by banks. Null when this login can't report terms; undefined
 * when asking failed for now.
 */
async function loanTerms(token: string): Promise<Map<string, Terms> | null | undefined> {
  try {
    const { liabilities: l } = await plaid<PlaidLiabilities>('/liabilities/get', {
      access_token: token,
    });
    const out = new Map<string, Terms>();
    const pct = (n: number | null | undefined) =>
      n == null || !Number.isFinite(n) || n < 0 || n > 100 ? null : n;
    for (const c of l.credit ?? [])
      if (c.account_id)
        out.set(c.account_id, {
          rate: pct((c.aprs.find((a) => a.apr_type === 'purchase_apr') ?? c.aprs[0])?.apr_percentage),
          minimum: c.minimum_payment_amount,
          nextDue: c.next_payment_due_date,
          lastPayment: c.last_payment_amount,
        });
    for (const s of l.student ?? [])
      if (s.account_id)
        out.set(s.account_id, {
          rate: pct(s.interest_rate_percentage),
          minimum: s.minimum_payment_amount,
          nextDue: s.next_payment_due_date,
          lastPayment: s.last_payment_amount,
        });
    for (const m of l.mortgage ?? [])
      if (m.account_id)
        out.set(m.account_id, {
          rate: pct(m.interest_rate?.percentage),
          minimum: m.next_monthly_payment,
          nextDue: m.next_payment_due_date,
          lastPayment: m.last_payment_amount,
        });
    return out;
  } catch (e) {
    if (e instanceof PlaidError && e.code && RELINK.has(e.code)) throw e;
    if (e instanceof PlaidError && e.code && NO_TERMS.has(e.code)) return null;
    return undefined;
  }
}

type PlaidTxn = {
  transaction_id: string;
  account_id: string;
  amount: number;
  iso_currency_code: string | null;
  date: string;
  name: string;
  merchant_name?: string | null;
  original_description?: string | null;
  counterparties?: { name: string; type: string }[] | null;
  pending: boolean;
  payment_channel?: string | null;
  personal_finance_category?: { primary: string; detailed: string } | null;
};

type SyncPage = {
  added: PlaidTxn[];
  modified: PlaidTxn[];
  removed: { transaction_id: string }[];
  next_cursor: string;
  has_more: boolean;
  transactions_update_status?: string;
};

const UPSERT_BATCH = 200;

// The business paid, from Plaid's counterparties: not the bank or the card.
const PAYEE_TYPES = ['merchant', 'marketplace', 'income_source'];
const payeeOf = (t: PlaidTxn) =>
  t.counterparties?.find((c) => PAYEE_TYPES.includes(c.type) && c.name)?.name ?? null;

/** Fetches what's new from one bank login and stores it, sealed. */
async function sync(ctx: ActionCtx, item: Id<'plaidItems'>, attempt: number) {
  const row = await ctx.runQuery(internal.bankStore.item, { item });
  if (!row) return;
  // Another sync of this bank is running; it will run once more when done.
  if (!(await ctx.runMutation(internal.bankStore.startSync, { item, attempt }))) return;
  const { userId, settings } = row;
  try {
    const token = await openToken(userId, row.itemId, row.token);
    // Plaid's cached balances, refreshed by the bank about daily. Real-time
    // balances (/accounts/balance/get) are billed per call, so they're not used.
    const { accounts } = await plaid<{ accounts: PlaidAccount[] }>('/accounts/get', {
      access_token: token,
    });
    // Loan and card terms are balance data: only fetched while balances are on.
    const hasDebt = accounts.some((a) => a.type === 'credit' || a.type === 'loan');
    const terms = settings.balances && hasDebt && !row.noTerms ? await loanTerms(token) : undefined;
    await ctx.runMutation(internal.bankStore.saveAccounts, {
      item,
      termsChecked: !!terms,
      noTerms: terms === null,
      accounts: await Promise.all(
        accounts.map(async (a) => ({
          key: await plaidKey(userId, 'account', a.account_id),
          info: await sealFor(userId, {
            name: a.name,
            officialName: a.official_name,
            mask: a.mask,
            type: a.type,
            subtype: a.subtype,
          } satisfies AccountInfo),
          ...(settings.balances
            ? {
                balance: await sealFor(userId, {
                  current: a.balances.current,
                  available: a.balances.available,
                  limit: a.balances.limit,
                  currency: a.balances.iso_currency_code,
                } satisfies Balance),
              }
            : {}),
          ...(terms?.has(a.account_id)
            ? { terms: await sealFor(userId, terms.get(a.account_id)!) }
            : {}),
        })),
      ),
    });

    if (settings.transactions) {
      const start = row.cursor ? await openFor<string>(userId, row.cursor) : undefined;
      let changes: { upserts: PlaidTxn[]; removed: string[]; cursor: string | undefined };
      let status: string | undefined;
      for (let tries = 0; ; tries++) {
        changes = { upserts: [], removed: [], cursor: start };
        try {
          for (;;) {
            const page = await plaid<SyncPage>('/transactions/sync', {
              access_token: token,
              count: 500,
              // Some cards (Wealthsimple's prepaid Visa) only name the store here.
              options: { include_original_description: true },
              ...(changes.cursor ? { cursor: changes.cursor } : {}),
            });
            changes.upserts.push(...page.added, ...page.modified);
            changes.removed.push(...page.removed.map((r) => r.transaction_id));
            changes.cursor = page.next_cursor;
            status = page.transactions_update_status;
            if (!page.has_more) break;
          }
          break;
        } catch (e) {
          // The bank changed something mid-way: start over from the saved cursor.
          if (
            e instanceof PlaidError &&
            e.code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' &&
            tries < 3
          )
            continue;
          throw e;
        }
      }
      const sealed = await Promise.all(
        changes.upserts.map(async (t) => ({
          key: await plaidKey(userId, 'transaction', t.transaction_id),
          accountKey: await plaidKey(userId, 'account', t.account_id),
          day: t.date,
          data: await sealFor(userId, {
            amount: t.amount,
            name: t.name,
            merchant: t.merchant_name ?? null,
            counterparty: payeeOf(t),
            raw: t.original_description ?? null,
            category: t.personal_finance_category?.primary ?? null,
            detailed: t.personal_finance_category?.detailed ?? null,
            channel: t.payment_channel ?? null,
            pending: t.pending,
            currency: t.iso_currency_code,
          } satisfies TxnData),
        })),
      );
      const removed = await Promise.all(
        changes.removed.map((id) => plaidKey(userId, 'transaction', id)),
      );
      const cursor = changes.cursor ? await sealFor(userId, changes.cursor) : undefined;
      for (let i = 0; i === 0 || i < sealed.length; i += UPSERT_BATCH) {
        const last = i + UPSERT_BATCH >= sealed.length;
        await ctx.runMutation(internal.bankStore.saveTransactions, {
          item,
          upserts: sealed.slice(i, i + UPSERT_BATCH),
          removed: i === 0 ? removed : [],
          ...(last && cursor ? { cursor } : {}),
        });
      }
      // Right after linking, the bank may still be gathering history.
      if (status !== 'HISTORICAL_UPDATE_COMPLETE' && attempt < 6)
        await ctx.scheduler.runAfter(30000 * (attempt + 1), internal.plaid.syncItem, {
          item,
          attempt: attempt + 1,
        });
    }
    await ctx.runMutation(internal.bankStore.finishSync, { item, status: 'ok' });
  } catch (e) {
    const relink = e instanceof PlaidError && !!e.code && RELINK.has(e.code);
    // Only Plaid's error code and the endpoint: never account or transaction data.
    if (e instanceof PlaidError) console.warn(`Bank sync failed at ${e.path}: ${e.code ?? 'unknown'}`);
    await ctx.runMutation(internal.bankStore.finishSync, {
      item,
      status: relink ? 'relink' : 'error',
    });
    if (!(e instanceof PlaidError)) throw e;
  }
}

export const syncItem = internalAction({
  args: { item: v.id('plaidItems'), attempt: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    await sync(ctx, args.item, args.attempt ?? 6);
    return null;
  },
});

/** Disconnects a bank at Plaid and deletes everything stored from it. */
export const removeBank = action({
  args: { item: v.id('plaidItems') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await signedIn(ctx);
    const row = await ownItem(ctx, userId, args.item);
    await forget(userId, row.itemId, row.token);
    await ctx.runMutation(internal.bankStore.removeItem, { item: args.item });
    return null;
  },
});

async function forget(userId: Id<'users'>, itemId: string, sealedToken: string) {
  try {
    const token = await openToken(userId, itemId, sealedToken);
    await plaid('/item/remove', { access_token: token });
  } catch (e) {
    // Already removed or expired at Plaid. The local data goes either way.
    console.warn('Plaid item removal failed', e instanceof PlaidError ? e.code : String(e));
  }
}

/** Revokes an access token at Plaid, after its account was deleted. */
export const forgetAtPlaid = internalAction({
  args: { userId: v.id('users'), itemId: v.string(), token: v.string() },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await forget(args.userId, args.itemId, args.token);
    return null;
  },
});

/** Every few hours, from crons.ts: syncs every bank login, spread out. */
export const syncAll = internalAction({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    let after: Id<'plaidItems'> | undefined;
    let delay = 0;
    for (;;) {
      const page: { ids: Id<'plaidItems'>[]; cursor: string | null } = await ctx.runQuery(
        internal.bankStore.allItems,
        after ? { after } : {},
      );
      for (const item of page.ids) {
        await ctx.scheduler.runAfter(delay, internal.plaid.syncItem, { item });
        delay += 2000;
      }
      if (!page.cursor) break;
      after = page.cursor as Id<'plaidItems'>;
    }
    return null;
  },
});

// Webhooks. Plaid signs each one with a JWT (ES256) in the Plaid-Verification
// header. It names a key fetched from Plaid, carries the time it was sent and
// the SHA-256 of the body. Anything that doesn't check out is refused.
const verificationKeys = new Map<string, CryptoKey>();

const fromBase64Url = (text: string) => {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
};
const decodePart = <T>(part: string) =>
  JSON.parse(new TextDecoder().decode(fromBase64Url(part))) as T;

export async function verifyWebhook(body: string, jwt: string | null) {
  if (!jwt) return false;
  const parts = jwt.split('.');
  if (parts.length !== 3) return false;
  try {
    const header = decodePart<{ alg?: string; kid?: string }>(parts[0]);
    if (header.alg !== 'ES256' || !header.kid) return false;
    let key = verificationKeys.get(header.kid);
    if (!key) {
      const { key: jwk } = await plaid<{
        key: { kty: string; crv: string; x: string; y: string; expired_at: number | null };
      }>('/webhook_verification_key/get', { key_id: header.kid });
      if (jwk.expired_at) return false;
      key = await crypto.subtle.importKey(
        'jwk',
        { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
        { name: 'ECDSA', namedCurve: 'P-256' },
        false,
        ['verify'],
      );
      verificationKeys.set(header.kid, key);
    }
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      fromBase64Url(parts[2]),
      new TextEncoder().encode(parts[0] + '.' + parts[1]),
    );
    if (!valid) return false;
    const claims = decodePart<{ iat?: number; request_body_sha256?: string }>(parts[1]);
    if (!claims.iat || Math.abs(Date.now() / 1000 - claims.iat) > 5 * 60) return false;
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)),
    );
    const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
    const expected = claims.request_body_sha256 ?? '';
    // Compare in constant time.
    let diff = hex.length ^ expected.length;
    for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ (expected.charCodeAt(i) || 0);
    return diff === 0;
  } catch {
    return false;
  }
}

/** Acts on a verified webhook. */
export async function handleWebhook(
  ctx: ActionCtx,
  hook: { webhook_type?: string; webhook_code?: string; item_id?: string; error?: { error_code?: string } | null },
) {
  if (!hook.item_id) return;
  const item = await ctx.runQuery(internal.bankStore.itemByPlaidId, { itemId: hook.item_id });
  if (!item) return;
  const code = hook.webhook_code ?? '';
  const sync = () => ctx.scheduler.runAfter(0, internal.plaid.syncItem, { item: item._id });
  if (hook.webhook_type === 'TRANSACTIONS') {
    if (code === 'SYNC_UPDATES_AVAILABLE' || code === 'DEFAULT_UPDATE' || code === 'INITIAL_UPDATE' || code === 'HISTORICAL_UPDATE')
      await sync();
    return;
  }
  if (hook.webhook_type === 'ITEM') {
    if (code === 'LOGIN_REPAIRED') {
      await ctx.runMutation(internal.bankStore.setStatus, { itemId: item.itemId, status: 'ok' });
      await sync();
    } else if (code === 'NEW_ACCOUNTS_AVAILABLE') {
      await sync();
    } else if (
      code === 'PENDING_EXPIRATION' ||
      code === 'PENDING_DISCONNECT' ||
      code === 'USER_PERMISSION_REVOKED' ||
      code === 'USER_ACCOUNT_REVOKED' ||
      (code === 'ERROR' && RELINK.has(hook.error?.error_code ?? ''))
    ) {
      await ctx.runMutation(internal.bankStore.setStatus, { itemId: item.itemId, status: 'relink' });
    }
  }
}

/** Checks the Plaid keys work: `npx convex run plaid:checkSetup`. */
export const checkSetup = internalAction({
  args: {},
  returns: v.string(),
  handler: async () => {
    await plaid('/link/token/create', {
      user: { client_user_id: 'setup-check' },
      client_name: 'Timework',
      products: ['transactions'],
      optional_products: ['liabilities'],
      country_codes: ['CA', 'US'],
      language: 'en',
    });
    return `Plaid ${env.PLAID_ENV ?? 'sandbox'} keys work.`;
  },
});

/**
 * Sandbox only: links a test bank to an account without opening Link, with
 * everything turned on. Plaid's "user_transactions_dynamic" test user has
 * realistic pay, bills and subscriptions.
 * `npx convex run plaid:sandboxLink '{"userId": "<users _id>"}'`
 */
export const sandboxLink = internalAction({
  args: { userId: v.id('users'), testUser: v.optional(v.string()) },
  returns: v.id('plaidItems'),
  handler: async (ctx, { userId, testUser }) => {
    if ((env.PLAID_ENV ?? 'sandbox') !== 'sandbox')
      throw new ConvexError('sandboxLink only works with PLAID_ENV=sandbox.');
    const { public_token } = await plaid<{ public_token: string }>('/sandbox/public_token/create', {
      institution_id: 'ins_109508', // First Platypus Bank, a Plaid test bank
      initial_products: ['transactions'],
      options: {
        webhook: env.CONVEX_SITE_URL + '/plaid/webhook',
        override_username: testUser ?? 'user_transactions_dynamic',
        override_password: 'pass_good',
      },
    });
    return await connect(ctx, userId, public_token, {
      balances: true,
      transactions: true,
      pay: true,
      household: true,
    });
  },
});

/** Sandbox only: asks Plaid to send a test webhook for the person's banks. */
export const sandboxWebhook = internalAction({
  args: { userId: v.id('users') },
  returns: v.number(),
  handler: async (ctx, { userId }): Promise<number> => {
    if ((env.PLAID_ENV ?? 'sandbox') !== 'sandbox') throw new ConvexError('Sandbox only.');
    const items: Doc<'plaidItems'>[] = await ctx.runQuery(internal.bankStore.userItems, { userId });
    for (const item of items) {
      const token = await openToken(userId, item.itemId, item.token);
      await plaid('/sandbox/item/fire_webhook', {
        access_token: token,
        webhook_code: 'SYNC_UPDATES_AVAILABLE',
      });
    }
    return items.length;
  },
});
