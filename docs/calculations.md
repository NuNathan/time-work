# Time, earnings and backups

## How the timer counts

Each start or resume opens a session. Pause closes it. The task total sums the
milliseconds in every session before rounding down to whole seconds for display.
For example, pausing at 5.8 seconds shows 5. After resuming, the display
reaches 6 after another 0.2 seconds. The saved timestamps keep millisecond
precision, and the time spent saving the pause does not count toward the task.
A screen tick earlier than a session's start contributes zero for that session.
Manual entries do not interrupt a running timer.

Older versions sometimes left a timer open behind a manual entry. If another
tracked session started later, Timework uses that start as the missing stop.
For a final open session on an ended task, it uses the task's end. These are
upper bounds. Check the time log and edit the entry if you stopped earlier.

## Correcting time and rates

For a manual session, enter the duration and the local date and time it ended.
The preview shows the calculated start. Overlapping sessions both count, so
review the warning before saving. To correct a completed session, use its
pencil icon. Editing the rate alone preserves the exact timestamps.

A workplace's default rate is copied to a new task. Each tracked session
uses the task rate when it starts, even if you change the rate while it runs.
A blank rate records unpaid time. Sessions from older versions use the saved
task rate until you correct them. Changing the task rate preserves that value
on older entries. The app cannot recover previous rates that were never saved.

## Analysis

Timework splits sessions at local midnight on January 1. It calculates earnings
using the actual elapsed time on either side. All time adds the yearly results.
Archived workplaces and ended tasks still count.

Tax estimates assume an Alberta employee with only the recorded earnings.
Timework combines workplaces for each year and estimates federal and provincial
income tax, employee CPP including CPP2, and EI. It accounts for the basic
personal amounts, Canada employment amount, base CPP and EI credits, and the
enhanced CPP deduction. It does not model individual eligibility, extra credits,
other income or deductions, self-employment, or each employer's pay periods.
This is a planning estimate. It may differ from a pay stub or tax return.

The app includes 2025 and 2026. If paid work falls outside those years in the
selected period, Analysis still shows gross earnings and pre-tax savings.
It omits estimates for the whole period to avoid showing a partial total.

Use the Canada Revenue Agency's [2025 income tax brackets](https://www.canada.ca/en/revenue-agency/services/tax/individuals/tax-rates-brackets/last-year.html)
and [2026 income tax brackets](https://www.canada.ca/en/revenue-agency/services/tax/individuals/tax-rates-brackets/current-year.html)
for annual rates. The [2025 T4127](https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/payroll-deductions-t4127-payroll-deductions-formulas/t4127-jan-120th-edition-effective-january-1-2025/t4127-jan-payroll-deductions-formulas-computer-programs.html)
and [2026 T4127](https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/payroll-deductions-t4127-payroll-deductions-formulas/t4127-jan-122nd-edition-effective-january-1-2026/t4127-jan-payroll-deductions-formulas-computer-programs.html)
provide the personal amounts and contribution tables.

## Archive and restore

Archiving pauses the workplace's timers and hides them from Timers. Restore
the workplace to resume work. Permanent deletion is available in Archived.

Export as ZIP includes CSV reports and a JSON backup. Import from ZIP validates
the JSON and shows counts before any changes. Merge adds new workplace and
task IDs. When a task already exists, its local sessions stay exactly as they
are. Older backups lack session IDs, so importing those sessions again could
double-count time. Merge also skips running tasks under a locally archived
workplace. Replace restores the entire backup after confirmation, including
any running timers with their original start times. Pause timers before
exporting if you want a fixed snapshot.
