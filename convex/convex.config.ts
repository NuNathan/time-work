import { defineApp } from 'convex/server';
import { v } from 'convex/values';
import auth from '@convex-dev/auth/convex.config.js';
import authPassword from '@convex-dev/auth/components/password/convex.config.js';
import authUsername from '@convex-dev/auth/components/username/convex.config.js';

import migrations from '@convex-dev/migrations/convex.config.js';
import rateLimiter from '@convex-dev/rate-limiter/convex.config.js';
const app = defineApp({
  env: {
    // Encrypts the authenticator keys in the twoFactor table: 64 hex
    // characters, from `openssl rand -hex 32`. Losing or changing it turns off
    // codes from authenticator apps for everyone; recovery codes still work.
    TWO_FACTOR_KEY: v.string(),
    // Plaid API keys, from https://dashboard.plaid.com/developers/keys. Optional
    // so the app deploys before they're set; the Plaid functions refuse to run
    // without them. PLAID_ENV picks which Plaid host the keys belong to.
    PLAID_CLIENT_ID: v.optional(v.string()),
    PLAID_SECRET: v.optional(v.string()),
    PLAID_ENV: v.optional(v.union(v.literal('sandbox'), v.literal('production'))),
    // Encrypts everything stored from banks: 64 hex characters, from
    // `openssl rand -hex 32`. Losing or changing it makes stored bank data
    // unreadable; reconnecting the banks fetches it again.
    BANK_DATA_KEY: v.string(),
    // Who may create an account: email addresses, and whole domains written
    // as @example.com, separated by commas or spaces. Leave it blank or unset
    // to let anyone sign up. Existing accounts can always sign in.
    SIGNUP_EMAILS: v.optional(v.string()),
  },
});
app.use(migrations);
app.use(rateLimiter);
app.use(auth);
app.use(authPassword);
app.use(authUsername);
export default app;
