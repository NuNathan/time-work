# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v54.0.0/ before writing any code.

<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and
recommended components may all have changed. Before writing any Convex code,
read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant
guide in `node_modules/convex/docs/`. They match the installed version.

<!-- prettier-ignore -->
If your user has no Convex account, `npx convex dev` runs a backend on this
machine only. To put the app online without an account, follow
`node_modules/convex/docs/auth.md`.

`npx convex dev` adds this block back if it's removed, so commit it with your
work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->

## Repository layout

This is an npm workspace. Install and run scripts from the root.

- `apps/mobile`: the Expo app. Run Expo commands from this folder, or use
  `npm run mobile` at the root.
- `apps/web`: the Vite website (`npm run web`).
- `packages/core`: shared, platform-free calculations and their tests
  (`npm test`). Import as `@timework/core/<module>`.
- `convex`: the backend, kept at the root so `npx convex dev` runs from here.
  The apps import it as `@backend/...`.
