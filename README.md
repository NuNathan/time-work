# Timework

Track hours, shifts, tips and pay on your phone or in a browser. Open
**My work → Log hours** to enter a day or a week. Set usual weekly hours
on a workplace to prefill each week. **Clock in** starts a shift or a named task.

Sign in with the same email and password on both devices to sync. Your
province or territory sets the [tax estimate](docs/calculations.md#analysis). **Continue without
an account** saves work on that phone or in that browser profile. Use a ZIP
backup to move browser-only records to an account.

| Folder | What it is |
| --- | --- |
| [apps/mobile](apps/mobile) | The phone app: [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/), React Native 0.88, Expo Router |
| [apps/web](apps/web) | The Vite and React website for tracking work, analysis, taxes, households, budgets and money flow |
| [packages/core](packages/core) | Calculations both apps share: time, hours, tips, earnings, taxes, backups and sync logic, with tests |
| [convex](convex) | The backend: accounts, synced records, households and budgets |
| [docs](docs) | How things work and how to design screens |

Use Node.js 26, the current LTS line. That's what `engines` in the root
`package.json` asks for and what Vercel builds with. This is an npm
workspace, so install once at the root.

## Get started

```bash
npm ci
```

Run each of these in its own terminal from the repo root:

```bash
npx convex dev      # the backend; keep it running while you change convex/
npm run mobile      # the phone app (Expo); scan the QR code with Expo Go
npm run web         # the website at http://localhost:5173
```

Each app reads the Convex URL from its own `.env.local`:
`apps/mobile/.env.local` sets `EXPO_PUBLIC_CONVEX_URL` and
`apps/web/.env.local` sets `VITE_CONVEX_URL`. Both point at the deployment in
the root `.env.local`. See [Accounts, sync and the website](docs/sync.md).

Checks:

```bash
npm test            # calculations, website, Convex functions and phone sync
npm run typecheck   # convex, core, mobile and web
npm run lint        # the phone app
npm run build -w @timework/web
```

## Deploy the website to Vercel

[apps/web/vercel.json](apps/web/vercel.json) does the configuration. On each
push, Vercel installs the website and the root packages, deploys `convex/` to
your **production** Convex deployment, then builds `apps/web` pointed at it.
Its commands start with `cd ../..` because `convex/` and the lockfile live at
the repository root.

1. In the [Convex dashboard](https://dashboard.convex.dev), open this
   project, switch to the production deployment (create it if asked), and
   under **Settings → General** generate a **production deploy key** with the
   `deployment:deploy` permission.
2. In Vercel, **Add New → Project** and import this repository. Set
   **Root Directory** to `apps/web` and keep **Include files outside the root
   directory** on. Build settings come from `apps/web/vercel.json`, so leave
   them alone.
3. Under **Environment Variables**, add `CONVEX_DEPLOY_KEY` with the key,
   for the **Production** environment only, then deploy.

Production starts with no accounts or data; the dev deployment you use with
`npx convex dev` is separate. Pushes that only change the phone app or docs
skip the website build. For preview deployments per branch, add a Convex
**preview** deploy key as `CONVEX_DEPLOY_KEY` for the **Preview** environment.

The phone app still points at the dev deployment through
`apps/mobile/.env.local`. Before giving it to other people, set
`EXPO_PUBLIC_CONVEX_URL` to the production URL (shown in the Convex dashboard)
when you build it, so the app and the website share accounts.

## Designing a screen

Start with the [Timework design guide](docs/design.md). It covers the visual
language of both apps, component choices and the review checklist. The
[screen template](apps/mobile/docs/ScreenTemplate.tsx) is a working example
that stays outside the router.

## Tracking, taxes and backups

See [Time, earnings and backups](docs/calculations.md) for session
corrections, rate changes, tax estimates and import behavior.

## Expo Go from WSL 2

Connect your phone to the same local network as your PC, then scan the terminal
QR code in Expo Go. Press `c` in the terminal to show the code again.

In WSL 2 NAT mode, startup uses Windows Node.js (`node.exe` on your WSL PATH)
to relay traffic from the Windows LAN address to Metro. Expo detects the address
and port on each start. Devices on the same subnet can reach the dev server
until you press Ctrl+C. Use `npm run mobile -- --localhost` to keep it local.
