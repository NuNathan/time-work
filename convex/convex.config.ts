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
  },
});
app.use(migrations);
app.use(rateLimiter);
app.use(auth);
app.use(authPassword);
app.use(authUsername);
export default app;
