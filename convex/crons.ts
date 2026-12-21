import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

// Webhooks bring new transactions as they happen; this catches any that were
// missed and keeps balances fresh.
crons.interval('sync banks', { hours: 6 }, internal.plaid.syncAll, {});

export default crons;
