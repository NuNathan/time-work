# Accounts, sync and the website

On first launch the phone app asks how to keep data:

- **Create an account** or **I already have an account.** The account is the
  single source of truth. The phone keeps the account's data in memory only,
  downloaded fresh on each launch. The website reads the same account.
- **Continue without an account.** Everything is saved on the phone and
  nothing is uploaded. **Analysis → Account and data** offers **Create
  account** or **Sign in** later. Either one moves everything on the phone to
  the account and removes the phone's copy.

Create an account with a full name, email address, province or territory,
password and matching confirmation. Sign in with the email address and
password on either device. Change the name or tax residence in **Account**
on the website. The phone also offers tax residence under **Analysis**.
Household members see the name and province or territory. The sign-in email
is private to the account.

Convex Auth uses the trimmed, lowercased email address (up to 100 characters)
as its unique login identifier. The app does not verify mailbox ownership or
send password reset emails. Phones keep the session in the keychain or
keystore with `expo-secure-store`. The website keeps it in `localStorage`.

## Browser-only work

Choose **Continue without an account** on the website to log work, manage
workplaces, and review pay and taxes. The tab remembers this choice through
reloads. Work stays in this site's local storage until you clear it. Anyone
using the same browser profile can open it. Private browsing may discard
records when the session ends.

To move this work to an account, choose **Browser data → Export as ZIP**,
then **Return to sign in**. Sign in and select **Account → Import from ZIP**.
Review the counts and choose **Merge new records** to keep your existing
account entries. The browser copy stays separate. Only work saved in the
account syncs to your phone.

## With an account

- **Saving.** Every change uploads within about half a second. Changes from
  other devices and the website arrive live.
- **Offline.** Keep working. Changes the server hasn't confirmed wait in the
  outbox, which is saved on the phone so it survives the app closing. Each one
  is removed once the server confirms it. The status line in Analysis shows
  how many are waiting.
- **Opening the app offline.** The account is the only full copy, so the app
  shows **You’re offline** and opens once it connects. Changes waiting in the
  outbox upload first.
- **Sign out.** Returns to the welcome screen. Nothing from the account stays
  on the phone. If changes haven't uploaded yet, the app warns first.
- **Session ended elsewhere** (expired, or the account was deleted on the
  website). The app returns to the welcome screen. Unsent changes stay in the
  outbox and upload if the same account signs in again.

## Deleting data

The phone app has no delete options. Without an account the data is only on
the phone; delete it from the phone's app settings, as below. With an
account:

| Where                                                          | What it does                                                                                                                                               |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Website → **Account → Delete account** (asks for the password) | Deletes the login and profile, every synced record, the personal budget and the household membership. Phones signed in to the account return to the welcome screen. |
| Terminal, as the deployment owner                              | `npx convex run account:deleteByEmail '{"email":"someone@example.invalid"}'` does the same.                                                                          |

App Store review requires in-app account deletion for apps that let people
create accounts (guideline 5.1.1(v)). Before submitting to Apple, add a
**Delete account** button to the phone app or link to the website's Account
page from the app. `api.account.deleteAccount` already does the work.

Convex Auth has no function for deleting a password hash, so each deleted
account leaves one row in `authPassword` → `passwords` and one in `auth` →
`createdUserIds`. They can't be used to sign in, because the login and
user no longer exist. Delete them from the Convex dashboard's Data page if you
need them gone.

To reset a phone by hand, including the saved sign-in:

- **Web build:** DevTools → Application → Storage → **Clear site data**.
- **Android Expo Go:** Settings → Apps → Expo Go → Storage → **Clear storage**.
  This resets every project in Expo Go, not just Timework.
- **iOS Expo Go:** delete and reinstall Expo Go.

A signed-in user can change their password with the `changePassword` function.

## Upgrading a deployment with username accounts

The [signup mutation](../convex/auth.ts) wraps the Convex Auth username and
password method. It validates and writes profile fields in the same transaction
as registration. Convex 1.52 exposes the method's handler through `_handler`
at runtime. Retest signup and session creation whenever upgrading Convex Auth
or Convex.

For a deployment that still has legacy users, first deploy an intermediate
schema that accepts missing `fullName` and `province` fields. Run the internal
[migrations](../convex/migrations.ts) on that deployment before requiring
those fields. Use `migrations:assignProfile` with `previousLogin`, `email` and
`fullName` for each real account. This preserves the user ID, password,
work, household and budget, and assigns Alberta. Correct the residence for
anyone outside Alberta. The `sampleProfiles` and `officePay` migrations are
only for known development fixtures. Verify every account before deploying
the required fields. A new deployment needs no backfill.

## Households and budgets

A household is a group of accounts that can see each other's records on the
website and share a budget. Anyone with the invite code can join, up to 12
people. Whoever created it can rename it, replace the code and remove members.
When they leave, the longest-standing member takes over. The last person to
leave deletes it and its budget.

Each person and each household can have one budget of up to 40 monthly
categories, plus spending entries by month. A personal budget also has an
income basis (from logged work, or entered amounts). A household budget lists
shared costs, each with a split (even, by income, or custom percents); its
income is the sum of its members' own take-home pay, and each member's part
of the shared costs appears in their personal budget. Household spending
entries record who paid, for settling up.

One member at a time edits the shared costs. The first change takes a lock
that the page renews every 30 seconds while the edits are open. Others see
who is editing, and their plan is read-only until that person saves or
discards. A closed tab frees the lock within two minutes. Each save also
checks the budget's `version`, so edits begun before someone else's save
can't overwrite it. Moving lines to the household and adding a goal to its
budget respect the lock too.

## How it works

| Piece                                                                                 | Job                                                                                                                                                |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| [convex/schema.ts](../convex/schema.ts)                                               | Synced records (`workplaces`, `tasks`, `hours`, `extra`), plus `households`, `members`, `budgets` and `expenses`.                                  |
| [convex/sync.ts](../convex/sync.ts)                                                   | `push` saves a batch of changes. `pull` is a live query for rows committed after a cursor. The website passes `userId` to read a household member. |
| [convex/access.ts](../convex/access.ts)                                               | Who is signed in, their household and budget. `canView` guards every read of someone else's data.                                                  |
| [convex/records.ts](../convex/records.ts)                                             | `findRecord` and `writeRecord`: every write to a synced table goes through these.                                                                  |
| [convex/households.ts](../convex/households.ts)                                       | Create, join, leave and manage a household.                                                                                                        |
| [convex/budgets.ts](../convex/budgets.ts)                                             | Budgets and spending for a person or their household.                                                                                              |
| [convex/account.ts](../convex/account.ts)                                             | `deleteAccount` (password required) and `deleteByEmail` for the terminal.                                                                       |
| [packages/core/src/sync.ts](../packages/core/src/sync.ts)                             | Pure logic: turning app data into records and back, finding local changes, merging remote ones.                                                    |
| [apps/mobile/store/mode.ts](../apps/mobile/store/mode.ts)                             | The choice made on the welcome screen, saved as `account-mode`. Moves phone data to an account.                                                    |
| [apps/mobile/store/storage.ts](../apps/mobile/store/storage.ts)                       | Reads and writes app data: on the phone without an account, in memory with one.                                                                    |
| [apps/mobile/store/sync-engine.ts](../apps/mobile/store/sync-engine.ts)               | Downloads the account, uploads edits and keeps the `outbox`.                                                                                       |
| [apps/mobile/components/work/sync.tsx](../apps/mobile/components/work/sync.tsx)       | Connects Convex, Convex Auth, the mode and the engine.                                                                                             |
| [apps/mobile/components/work/welcome.tsx](../apps/mobile/components/work/welcome.tsx) | The welcome, loading and offline screens.                                                                                                          |
| [apps/web/src/data.ts](../apps/web/src/data.ts)                                       | The website's live copy of each person's records.                                                                                                  |
| [apps/web/src/records.ts](../apps/web/src/records.ts)                                 | Record changes for My work, Workplaces, session edits and backup imports.                                                                         |

The app's screens read and write through `storage.ts` either way, so they
never wait on the network. With an account, the engine compares the in-memory
data with the last copy the server confirmed and uploads the difference. It
doesn't upload anything until the first download finishes. Logged hours and
extra pay are separate records, so adding tips on one device and hours on
another never collide.

Each row has a `data` field, or `null` when deleted, so other devices learn
about deletions. Each row also has an `updatedAt` commit timestamp. Commit
timestamps only increase, so a device asks for rows after the last one it saw
and never misses a change.

**Conflicts.** When two devices edit the same record before syncing, the edit
made later wins. Each change carries the time of its latest edit on its
device, and the server keeps whichever is newer. Shifts and tasks are the
exception: the server combines the sessions from both copies
(`resolvePush` and `mergeTask` in
[packages/core/src/sync.ts](../packages/core/src/sync.ts)), so clocking in
on a phone that was offline and adding a manual session on the website keeps
both. The newer copy's name and rate win. A session stopped on either device
stays stopped, and only the latest session can still be running.

Sessions have no ids, so a task records the start times of sessions deleted
from it in `deletedLogs`. The newer copy's deletions stick. The older copy's
deletions apply only to sessions the newer copy doesn't have, because it may
have added one back on purpose. When it's unclear, a session is kept rather
than lost. When the merged result differs from what a device sent, `push`
returns it in `merged` and the device adopts it.

`push` also checks each record (`recordProblem`): names, colors, rates, dates,
hours, pay amounts and session times. A record that fails is refused and
comes back in `rejected` with the server's copy, or null, so a device can't
get stuck resending it.

A workplace's shift history holds up to 500 sessions
(`SHIFT_HISTORY_LIMIT` in [time.ts](../packages/core/src/time.ts)), so no
record grows without end. Clocking in to a full one closes it and starts the
next.

**Editing on the website.** **My work** always shows your own records.
Log hours for a day or week, add tips or extra pay, clock in and out, or
start a task. Open a shift or task to review sessions, correct a time or
change the rate. **Workplaces** also lets you manage settings and past work.
Other household members' records are read-only.

Both modes use the same record format and validation. Signed-in edits go
through `push` and appear in the live `pull` feed. Browser-only edits go to
[local storage](../apps/web/src/browser-work.ts). Archiving a workplace
stops its running shifts and tasks. Deleting one also removes its tasks,
shifts, hours and extra pay. Account changes are sent in batches of up to
100 records.

**Live counters.** When someone is clocked in, the website's Overview counts
the time and pay up each second, like the phone. Nothing is sent while it
runs: clocking in syncs one record with the start time and rate, and
[live.tsx](../apps/web/src/live.tsx) works out the rest from the browser's
clock. Clocking out or pausing syncs one more change, and the counter goes
away live. Only that card re-renders each second; totals and charts refresh
once a minute.

**Older installs.** Versions before the welcome screen kept a full copy of the
account on the phone under `sync-state`. On first launch, unsynced edits from
that copy move to the outbox and the copy is removed.

## Changing the data model

A new field on a workplace, task, hours entry or extra pay entry needs three
changes, or sync drops it:

1. Add it to the type in [packages/core/src/types.ts](../packages/core/src/types.ts).
2. Add it to the matching validator in [convex/schema.ts](../convex/schema.ts),
   as `v.optional(...)` so existing rows stay valid.
3. Add it to the `pick` list for that record in `flatten` in
   [packages/core/src/sync.ts](../packages/core/src/sync.ts).

`packages/core/tests/sync.test.ts` round-trips a sample through `flatten` and
`build`, so extend the sample with the new field. If the field needs checking
on the server, add it to `recordProblem` in the same file.

## Tests

`npm test` runs the node:test suites in `packages/core` and `apps/web`, then
[vitest](../vitest.config.mts) for two more:

- `tests/convex`: the functions in `convex/` against convex-test's in-memory
  backend, such as push merges, who can pull whose records, households, the
  shared-costs lock and pay import. A stand-in auth component in
  `tests/convex/fake-auth` lets a test call as any user with
  `as(userId)`.
- `apps/mobile/tests`: the phone's sync engine, with an in-memory
  AsyncStorage.

## Deployments

The root `.env.local` holds `CONVEX_DEPLOYMENT` for `npx convex dev`.
`apps/mobile/.env.local` sets `EXPO_PUBLIC_CONVEX_URL` and
`apps/web/.env.local` sets `VITE_CONVEX_URL`, both to the dev deployment.
Keep `npx convex dev` running while you change anything in `convex/`.

Vercel deploys production: its build runs `npx convex deploy`, which pushes
`convex/` to the production deployment and builds the website with
`VITE_CONVEX_URL` set to it. See the README for the setup. Production has its
own accounts and data. Build the phone app with `EXPO_PUBLIC_CONVEX_URL` set to
the production URL before giving it to other people.
