# Designing Timework

A workday has two speeds. Someone recording work needs to pick a workplace,
type a number of hours and save, or clock in with one button. Someone checking a paycheque needs to slow down
and compare hours, rates and deductions. Give each screen the pace of its job.

<p>
  <img src="./examples/timers.png" width="19%" alt="My work with this week's hours, a running task and logged hours" />
  <img src="./examples/hours.png" width="19%" alt="The Log hours sheet prefilled with a workplace's default week" />
  <img src="./examples/shifts.png" width="19%" alt="A shift history showing the current shift and previous clock times" />
  <img src="./examples/session.png" width="19%" alt="Task details with the elapsed time, pay and time log" />
  <img src="./examples/analysis.png" width="19%" alt="Analysis with total earnings and pay by workplace" />
</p>

These examples use test records. The app starts with the user's own data.

## Decide where a feature belongs

Start with one sentence describing the moment someone reaches for the app.
Use that sentence to choose a home and a primary action.

| Moment                         | Home                 | First thing to see                                     | What stays secondary                       |
| ------------------------------ | -------------------- | ------------------------------------------------------ | ------------------------------------------ |
| “I worked 7.5 hours today.”    | My work              | Log hours, with the workplace, day and hours           | Earlier entries, rate preview              |
| “I made $85 in tips tonight.”  | My work              | Tips field in Log hours, or Add tips or extra pay      | Tax treatment, notes                       |
| “I’m starting work.”           | My work              | Workplace or task, duration and one clock control      | Session history and rate changes           |
| “I’m setting up a job.”        | Workplaces           | Name, identifying color, default rate and weekly hours | Logged hours, shifts, tasks and history    |
| “I need to correct a session.” | Shift or task detail | The workplace or task and its total                    | Individual sessions, newest first          |
| “What did I earn?”             | Analysis             | Period and earnings                                    | Breakdown, estimates, backups and deletion |

For example, a future filter for completed tasks belongs beside the task
list at a workplace. A deduction breakdown belongs under Analysis. Neither
needs a new tab. Add a tab only for a recurring job that needs direct access
from every other tab.

## My work

Most people know how long they worked and never clock in. Treat
**Log hours** as the primary action and **Clock in** as the secondary one.
Neither requires the other, and a workplace can use both.

- **Log hours** records a number of hours for a day or a Monday–Sunday week.
  It needs no start or end time. When a workplace has default weekly hours,
  the form opens on this week with that number filled in, so a regular office
  week takes one tap. Otherwise it opens on today. Show the pay preview under
  the field and block a second entry that covers the same day at that job.
  Keep daily and weekly values separate when switching periods. Choosing
  a different workplace resets both values and any unsaved tips.
- **Add tips or extra pay** sits below the two main actions on the phone.
  It records tips, salary, a bonus or other pay on a date. A job
  set to earn tips also gets a Tips field in Log hours for a single day, so
  a server records hours and tips in one sheet.
- **Clock in** offers **Shift** for clock in and clock out, and **Task**
  for a named assignment with Pause and Resume. Saving starts the clock
  immediately. A workplace keeps one shift history, so clocking in there
  again adds the next shift to it.
- The horizon headline is this week's total from both sources. Show the
  **Shifts and tasks** section only when one exists. Logged hours sit below it, newest
  first, and each row opens the same sheet for editing. **Pay** follows
  with the amount right-aligned.
- On a shift row, emphasize the workplace and label the duration **Current
  shift** or **Today**. On a task row, emphasize the assignment and show the
  workplace above it. Keep one primary button per row. Open the row for
  rates, corrections and manual sessions.

On Overview, classify pay by the workplace and payment type. Give self-employment its own category even when a freelancer records hours. Show only categories with earnings. Use the same labels in the chart and table.

When adding a way to record work, decide whether it describes a number of
hours or a span of clock time. Numbers belong in logged hours. Spans belong
in a shift or task's sessions. Don't invent clock times for a total.

In the interface, say **clock in**, **clock out**, **shift** and **task**.
Keep “timer” for code and these docs. A shift history is the record that
holds a workplace's shifts. **Stop tracking shifts** removes it from My work.

## Build the smallest useful screen

Copy [ScreenTemplate.tsx](../apps/mobile/docs/ScreenTemplate.tsx) into an appropriate route
when starting a new detail screen. It renders actual workplace rates, handles
loading and empty data, and opens an existing workplace. The template lives
outside `app/` so Expo Router never presents it as an extra destination.
It is included in the project's TypeScript check.

1. Replace the template's title, data and row action. Keep `Page detail` for
   a destination that needs Back. Use `Page` for a tab.
2. Choose one way to move forward. A row opens details. An independent
   button changes state. Put these side by side so pressing Pause never
   opens a different screen.
3. When the list is empty, move creation into the empty state. If a
   prerequisite is missing, link to it. Once records exist, put creation
   next to the section heading.
4. Use a sheet for one short edit. Keep the draft local. Close discards it.
   Save writes through the existing store and refreshes the parent. Give a
   longer investigation, such as a session log, its own route.

```text
Phone                         Wide window
Title              Action     Brand                    Tabs
                              Title                   Action
Current shift      Clock out  Current shift
Workplace                     Workplace        Time    Clock out
Time
                              Workplace
Workplace          Pause      Task             Time    Pause
Task
Time
Tabs
```

Keep names left aligned. On phones, stack the time below the name
and let the name wrap. On wide screens, align durations in one column.
Center only a short invitation or a single-purpose button. Let page content
scroll and keep navigation outside the scroll area.

## Visual rules

[The theme](../apps/mobile/constants/theme.ts) is the source of truth. Import the
semantic roles below instead of pasting hex values into a new screen.

| Token    | Value     | Job                                                          |
| -------- | --------- | ------------------------------------------------------------ |
| `canvas` | `#F6F5FB` | Quiet space between groups                                   |
| `paper`  | `#FFFFFF` | Lists, sheets and navigation                                 |
| `ink`    | `#241F3D` | Titles, names and amounts                                    |
| `slate`  | `#68647C` | Supporting text and inactive icons                           |
| `violet` | `#6243D9` | Main actions, selection and running time                     |
| `sun`    | `#FFCF79` | Current time and recorded intervals against the dark horizon |

The clock mark and the illustrated horizon belong to My work. The headline
is this week's hours. When shifts or tasks exist, the scale shows today's sessions for those on screen. Gold covers the
parts of the day those sessions occupy. Overlapping intervals share space.
Each task's number still shows its full duration. Keep illustration away
from control labels and never put a second landscape on a screen.

A workplace color identifies the workplace. Pair it with a name. It can
appear on a dot or an icon, never as the sole signal for an action or as
the background for text. Reserve `danger` for destructive actions. An
ordinary pause is reversible and stays violet.

Use Manrope throughout. The root layout loads the bundled fonts. Choose a
`Copy` kind for its meaning. Numbers use tabular figures so seconds can
change without shifting the rest of the row.

| Kind                 | Size    | Use                                                |
| -------------------- | ------- | -------------------------------------------------- |
| `title` / `heading`  | 32 / 22 | Screen title / section or sheet                    |
| `name`               | 18      | Task or workplace                                  |
| `body` / `action`    | 15      | Explanations / decisions                           |
| `note` / `label`     | 13      | Supporting detail / short identifier               |
| `number` / `display` | 26 / 48 | Comparable times / the single most important total |

Use the 4, 8, 12, 16, 24, 32 and 40 spacing steps. Start with 8 inside
a label group, 12 between related controls and 24 between sections. Use
a 12 radius for fields, 20 for grouped panels and 26 for sheets and the
horizon. Round buttons distinguish actions from information. Group
comparable rows in one panel with inset dividers.

At 760 logical pixels the tabs move from bottom to top. The main column
stops at 1040, details at 780 and forms at 480. Use `useWide()` to
change arrangement. Keep the reading and keyboard order consistent.

## Workplace forms and lists

Use the same order on both platforms. Ask for a name first, then group the
optional hourly rate and usual weekly hours on one line when space allows.
Give each employment type a full-width radio row with a short description.
Use a segmented control for the short tip choices. Hide payroll tips for
self-employed work. Finish with named color swatches and one save action.

Make the entire workplace row open its history, including the figures in
Analysis and Overview. Keep a keyboard-accessible link on the web. Give
archive, restore and delete their own controls so a tap on one cannot also
open the workplace.

## Component map

| Source                                                    | Reach for it when                                                                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ui.tsx](../apps/mobile/components/work/ui.tsx)           | `Page`, `Heading`, `Panel` and `Copy` set structure. `Button`, `IconButton`, `Field`, `Options`, `Segmented` and `Sheet` handle input.                                                  |
| [timers.tsx](../apps/mobile/components/work/timers.tsx)   | `TimerRow` pairs a shift or task with its control. `detailsOnly` opens a log. `Empty` offers a next step.                                                                 |
| [forms.tsx](../apps/mobile/components/work/forms.tsx)     | `WorkForm` and `WorkplaceForm` share edits across entry points.                                                                                                           |
| [hours.tsx](../apps/mobile/components/work/hours.tsx)     | `HoursForm` logs or edits a day or week. `HoursHistory` shows logged hours for one or all workplaces. `DateStepper` moves a day or week at a time and never passes today. |
| [extra.tsx](../apps/mobile/components/work/extra.tsx)     | `ExtraForm` adds or edits tips, salary, a bonus or other pay. `ExtraHistory` lists them.                                                                                          |
| [welcome.tsx](../apps/mobile/components/work/welcome.tsx) | `Welcome` asks for an account or phone-only use on first launch and after signing out. `Connecting` shows while an account loads or the phone is offline.                 |
| [account.tsx](../apps/mobile/components/work/account.tsx) | `AuthSheet` creates an account or signs in. `AccountPanel` shows account status and sign-out, or the option to create an account. See [sync.md](./sync.md).               |
| [art.tsx](../apps/mobile/components/work/art.tsx)         | Original vector artwork, including the clock mark and time slip.                                                                                                          |
| [use-work.ts](../apps/mobile/hooks/use-work.ts)           | `useWork` refreshes on focus. `useClock` supplies a tick to visible timers. Use `timerDisplay(task, now)` for the appropriate duration and label.                         |
| [Tab layout](../apps/mobile/app/%28tabs%29/_layout.tsx)   | Tab labels, Feather icons, selected states, insets and iOS press feedback.                                                                                                |

Choose `primary` for the next action, `secondary` for adjacent alternatives,
`quiet` for navigation and `danger` for irreversible decisions. Keep the
action verb the same in the trigger and confirmation. Use `confirmAction`
to name what will be lost. A failure should say what failed and give a
recovery step. Leave the draft intact when a save fails.

## Review before shipping

- Try an empty install, a long workplace name, a task without a rate, and
  a running task alongside a shift. Confirm that returning to the screen refreshes the data.
- Inspect 320 and 390 pixel widths, a wide window and larger system text.
  Keep taps at least 48 logical pixels. Check the keyboard, safe areas,
  focus ring, modal dismissal and screen reader names for icon buttons.
- Keep motion tied to a user action. Avoid looping decoration or animating
  each tick. If adding motion, respect the device's reduced motion setting.
- Check that timers visibly advance, pause without navigating, and still
  show the same elapsed time after reopening. Confirm any destructive
  path using disposable test data.
- Run `npx tsc --noEmit`, `npm run lint` and `npx expo export --platform all`.
  Check the result in Expo Go as well. A web screenshot cannot verify an
  Android keyboard, iOS haptics or the native share sheet.

## The website

The website ([apps/web](../apps/web)) supports the same work entries and
adds household and budget views. It shares the phone app's palette and Manrope, set as CSS variables in
[styles.css](../apps/web/src/styles.css). Keep both in step with
[the theme](../apps/mobile/constants/theme.ts).

- **Building blocks.** Use the pieces in [ui.tsx](../apps/web/src/ui.tsx)
  rather than writing their markup: `Panel` for a section with a heading,
  `Field` for a labelled control, `ErrorText` for an error and `Stat` for a
  figure. Run requests with `useSubmit` from
  [submit.ts](../apps/web/src/submit.ts), which handles the busy state and
  error message. Ask before anything that can't be undone with
  `ConfirmDialog` from [dialogs](../apps/web/src/dialogs/index.ts), not the
  browser's `confirm()`.
- **Layout.** A night-colored rail with the pages, and one filter row above
  the content it scopes (whose numbers, which period). Below 860px the rail
  becomes a top bar.
- **The pay stub.** Overview leads with a pay stub: earned, minus estimated
  tax, equals take-home, with a perforated top edge. It's the one decorative
  element. Everything else is flat panels with hairline edges.
- **Charts** follow the data-viz rules in
  [charts.tsx](../apps/web/src/charts.tsx): columns at most 24px wide with
  4px rounded tops, 2px gaps between stacked parts, a hairline grid, a tooltip
  on every column and a **Show table** view. Workplaces keep the colors
  chosen in the phone app. People in a household and tax parts use the
  validated categorical order in [analysis.ts](../apps/web/src/analysis.ts).
  Text is never set in a series color.
- **Money flow** ([sankey.tsx](../apps/web/src/sankey.tsx)) uses teal for
  income and red for money going out, with each label showing the amount and
  its share of gross pay. Colors are SVG attributes, so the PNG and SVG
  downloads match the screen.

- **My work** leads with **Log hours** and keeps **Clock in** and **Tips or
  extra pay** nearby. Show the timeline only when there are shifts or tasks.
  Their detail pages include rates, clock controls and session history.
- **Workplaces** shows settings and past work. Use the same wording in web
  dialogs and phone sheets. Ask for confirmation before deleting a record
  and require the workplace name before removing an entire workplace.
  The workplace colors and employment types come from
  [colors.ts](../packages/core/src/colors.ts) and
  [employment.ts](../packages/core/src/employment.ts), shared with the app.
- **Budget** has two tabs, **Monthly plan** and **Spending log**, for the
  personal or household budget. The plan groups categories under Spending
  and Savings, each row showing its share of take-home pay. The summary panel
  shows take-home, the split and what's left to plan (or over budget). It
  stays beside the list on wide screens and moves above it on narrow ones.
  Moving or removing a category, and **Choose what counts here** for which
  bank categories count toward it, are in the row's **⋯** menu. A bank
  transaction's category is a chip wherever it shows; choosing one opens a
  picker that applies to every payment to that payee or just the one, and
  shows where each category lands in the budget. Edits stay in a
  draft per budget until **Save budget**, so switching tabs or budgets
  doesn't lose them. Save only appears once something has changed.
- In a household, the tabs are **My budget** and **‹Household› shared
  costs**. Each shared cost has a split pill (Even, By income, or percents
  like 60 / 40) that opens the split editor, and a line under it with each
  person's part. The household summary shows combined take-home and, for each
  person, what they pay toward shared costs and what's left for their own
  budget. A personal budget starts with a read-only **Household share** group
  (amber) listing their part of each shared cost. The household spending log
  asks who paid and ends with **Settle up**: who owes whom this month.
