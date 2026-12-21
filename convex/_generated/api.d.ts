/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as account from "../account.js";
import type * as auth from "../auth.js";
import type * as bank from "../bank.js";
import type * as bankData from "../bankData.js";
import type * as bankStore from "../bankStore.js";
import type * as budgets from "../budgets.js";
import type * as crons from "../crons.js";
import type * as goals from "../goals.js";
import type * as householdTax from "../householdTax.js";
import type * as households from "../households.js";
import type * as http from "../http.js";
import type * as migrations from "../migrations.js";
import type * as plaid from "../plaid.js";
import type * as plans from "../plans.js";
import type * as sync from "../sync.js";
import type * as twoFactor from "../twoFactor.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  account: typeof account;
  auth: typeof auth;
  bank: typeof bank;
  bankData: typeof bankData;
  bankStore: typeof bankStore;
  budgets: typeof budgets;
  crons: typeof crons;
  goals: typeof goals;
  householdTax: typeof householdTax;
  households: typeof households;
  http: typeof http;
  migrations: typeof migrations;
  plaid: typeof plaid;
  plans: typeof plans;
  sync: typeof sync;
  twoFactor: typeof twoFactor;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  migrations: import("@convex-dev/migrations/_generated/component.js").ComponentApi<"migrations">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  auth: import("@convex-dev/auth/_generated/component.js").ComponentApi<"auth">;
  authPassword: import("@convex-dev/auth/components/password/_generated/component.js").ComponentApi<"authPassword">;
  authUsername: import("@convex-dev/auth/components/username/_generated/component.js").ComponentApi<"authUsername">;
};
