# Timework

This project uses [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/) with React Native 0.88. Use Node.js 22.13+ on the 22.x line or 24.3+ on the 24.x line.

## Designing a screen

Start with the [Timework design guide](docs/design.md). It covers the app’s
visual language, component choices and review checklist. The
[screen template](docs/ScreenTemplate.tsx) is a working example that stays
outside the router.

## Tracking and backups

See [Time, earnings and backups](docs/calculations.md) for session corrections,
rate changes, annual estimates and import behavior. Run `npm test` to check
these calculations and the timer regressions.

## Get started

1. Install dependencies

   ```bash
   npm ci
   ```

2. Start Expo (you can also use `npm start`)

   ```bash
   npx expo start
   ```

### Expo Go from WSL 2

Connect your phone to the same local network as your PC, then scan the terminal
QR code in Expo Go. Press `c` in the terminal to show the code again.

In WSL 2 NAT mode, startup uses Windows Node.js (`node.exe` on your WSL PATH)
to relay traffic from the Windows LAN address to Metro. Expo detects the address
and port on each start. Devices on the same subnet can reach the dev server
until you press Ctrl+C. Use `npx expo start --localhost` to keep it local.

### Ways to open the app

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

## Get a fresh project

When you're ready, run:

```bash
npm run reset-project
```

This command will move the starter code to the **app-example** directory and create a blank **app** directory where you can start developing.

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.
