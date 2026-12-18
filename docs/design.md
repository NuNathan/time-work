# Designing Timework

A workday has two speeds. Someone starting a shift needs to find the right
task and press one button. Someone checking a paycheque needs to slow down
and compare hours, rates and deductions. Give each screen the pace of its job.

<p>
  <img src="./examples/timers.png" width="30%" alt="Timers with two tasks, elapsed time and separate controls" />
  <img src="./examples/session.png" width="30%" alt="Task details with the elapsed time, pay and time log" />
  <img src="./examples/analysis.png" width="30%" alt="Analysis with the selected period and a savings estimate" />
</p>

These examples use test records. The app starts with the user's own data.

## Decide where a feature belongs

Start with one sentence describing the moment someone reaches for the app.
Use that sentence to choose a home and a primary action.

| Moment | Home | First thing to see | What stays secondary |
| --- | --- | --- | --- |
| “I’m starting work.” | Timers | Task, workplace, duration and one timer control | Session history and rate changes |
| “I’m setting up a job.” | Workplaces | Name, identifying color and default rate | Task lists and editing |
| “I need to correct a session.” | Task detail | The task and its total | Individual sessions, newest first |
| “What did I earn?” | Analysis | Period and earnings | Breakdown, estimates, backups and deletion |

For example, a future filter for completed tasks belongs beside the task
list at a workplace. A deduction breakdown belongs under Analysis. Neither
needs a new tab. Add a tab only for a recurring job that needs direct access
from every other tab.

## Build the smallest useful screen

Copy [ScreenTemplate.tsx](./ScreenTemplate.tsx) into an appropriate route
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
Workplace          Start      Workplace
Task                          Task             Time    Start
Time
                              Workplace
Workplace          Pause      Task             Time    Pause
Task
Time
Tabs
```

Keep names left aligned. On phones, stack the time below the task name
and let the name wrap. On wide screens, align durations in one column.
Center only a short invitation or a single-purpose button. Let page content
scroll and keep navigation outside the scroll area.

## Visual rules

[The theme](../constants/theme.ts) is the source of truth. Import the
semantic roles below instead of pasting hex values into a new screen.

| Token | Value | Job |
| --- | --- | --- |
| `canvas` | `#F6F5FB` | Quiet space between groups |
| `paper` | `#FFFFFF` | Lists, sheets and navigation |
| `ink` | `#241F3D` | Titles, names and amounts |
| `slate` | `#68647C` | Supporting text and inactive icons |
| `violet` | `#6243D9` | Main actions, selection and running time |
| `sun` | `#FFCF79` | Current time and recorded intervals against the dark horizon |

The clock mark and the illustrated horizon belong to Timers. The scale
shows today's sessions for the active tasks on screen. Gold covers the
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

| Kind | Size | Use |
| --- | --- | --- |
| `title` / `heading` | 32 / 22 | Screen title / section or sheet |
| `name` | 18 | Task or workplace |
| `body` / `action` | 15 | Explanations / decisions |
| `note` / `label` | 13 | Supporting detail / short identifier |
| `number` / `display` | 26 / 48 | Comparable times / the single most important total |

Use the 4, 8, 12, 16, 24, 32 and 40 spacing steps. Start with 8 inside
a label group, 12 between related controls and 24 between sections. Use
a 12 radius for fields, 20 for grouped panels and 26 for sheets and the
horizon. Round buttons distinguish actions from information. Group
comparable rows in one panel with inset dividers.

At 760 logical pixels the tabs move from bottom to top. The main column
stops at 1040, details at 780 and forms at 480. Use `useWide()` to
change arrangement. Keep the reading and keyboard order consistent.

## Component map

| Source | Reach for it when |
| --- | --- |
| [ui.tsx](../components/work/ui.tsx) | `Page`, `Heading`, `Panel` and `Copy` set structure. `Button`, `IconButton`, `Field`, `Choice` and `Sheet` handle input. |
| [timers.tsx](../components/work/timers.tsx) | `TimerRow` pairs a task with its control. `detailsOnly` opens a log. `Empty` offers a next step. |
| [forms.tsx](../components/work/forms.tsx) | `TaskForm` and `WorkplaceForm` share edits across entry points. |
| [art.tsx](../components/work/art.tsx) | Original vector artwork, including the clock mark and time slip. |
| [use-work.ts](../hooks/use-work.ts) | `useWork` refreshes on focus. `useClock` supplies a tick to visible timers. Pass it to `getElapsedMs(task, now)`. |
| [Tab layout](../app/%28tabs%29/_layout.tsx) | Tab labels, Feather icons, selected states, insets and iOS press feedback. |

Choose `primary` for the next action, `secondary` for adjacent alternatives,
`quiet` for navigation and `danger` for irreversible decisions. Keep the
action verb the same in the trigger and confirmation. Use `confirmAction`
to name what will be lost. A failure should say what failed and give a
recovery step. Leave the draft intact when a save fails.

## Review before shipping

- Try an empty install, a long workplace name, a task without a rate, and
  a running task. Confirm that returning to the screen refreshes the data.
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
