# Time, earnings and backups

## Log hours

Tap **Log hours** on **My work** or on a workplace. Choose **Day** or
**Week**, pick the date with the arrows and enter the hours as a decimal.
For example, 7.5 is 7 hours and 30 minutes. A day allows up to 24 hours,
and a week up to 168. Weeks run Monday to Sunday.

Give a workplace **default weekly hours** to set up a regular schedule.
Log hours then opens on the current week with that number filled in.
Change it before saving if you worked more or less.

An entry stores only the workplace, the day or week, the hours and the rate.
It has no clock times. The rate is copied from the workplace when you save,
so changing the workplace rate later keeps old entries as they were. Each day
can be covered only once per workplace. A weekly total blocks a daily entry
inside that week, and the reverse. If a shift or task already recorded time for that
day or week, the form shows how much so you can enter only the extra hours.

The week headline on My work adds logged hours that start this week to the
time recorded by clocking in this week. Analysis counts a weekly total in the year its
Sunday falls in, because the entry has no daily breakdown. A week from
Dec 28 to Jan 3 counts toward the new year.

## Pay

Use **Add pay** for a dated payment without hours. Choose **Tips**,
**Salary**, **Bonus** or **Other**, and whether the amount is **Before tax** or
**After tax**. It starts at the workplace's setting, and each entry can differ,
so a workplace can have take-home paycheques and before-tax cash tips. After-tax
pay counts as income. The tax estimate adds an estimate of the tax that likely
came off it, so the total covers all your pay, and shows what's still owed
separately (see [Analysis](#analysis)). An entry stores its
own setting only when it differs from the workplace (or came from a bank
deposit); otherwise it follows the workplace. For a salaried job, enter each
paycheque once. If you also want hours for that
work, leave the hourly rate blank to avoid counting the pay twice.

For a job that earns tips, set **Tips** when you create or edit the workplace.
**Log hours** offers a tips field for a single day and saves a separate entry.
Add weekly tips separately. Each entry keeps its own payment method.

Pay rules in **Banking → Pay** work the same way. A workplace can have any
number of them. Each says what its deposits are (pay, tips, bonus, other pay,
or just a label) and, separately, whether tax was already taken off. Pay and
bonuses with tax taken off are worked back to pay before tax, or kept as
take-home at a take-home workplace. Tips and other pay with tax taken off are
kept as take-home. Deposits with no tax taken off are added before tax and
taxed, whatever the workplace's usual setting. Deposits that aren't clearly payroll, like PayPal or e-transfers,
are listed under **Other money in** and can be matched the same way.

## How you're paid

On **Overview → Where your pay comes from**, all work at a self-employed
workplace belongs to **Self-employment**, including timed tasks, logged
hours and one-off payments. Employee shifts, tasks and logged hours count
as **Hourly pay**. Employee salary, tips, bonuses and other pay each have a
separate category. Changing a workplace's employment type reclassifies its
history. An old **Other** payment can be edited to **Salary**.

- **Employee** is the default. Wages, salary, bonuses and employer-controlled
  tips count toward income tax, pension contributions and EI. Direct employee
  tips count toward income tax. Outside Quebec, the estimate excludes them
  from CPP and EI and assumes no voluntary CPP election. For Quebec, it
  assumes tips declared in a regulated establishment. See the CRA's
  [tips and gratuities guide](https://www.canada.ca/en/revenue-agency/services/tax/canada-pension-plan-cpp-employment-insurance-ei-rulings/cpp-ei-explained/tips-gratuities.html).
- **Employee, no EI** excludes the job from EI. Use it only for confirmed
  non-insurable employment. See the CRA's
  [rules for related employees](https://www.canada.ca/en/revenue-agency/services/tax/canada-pension-plan-cpp-employment-insurance-ei-rulings/cpp-ei-explained/meaning-dealing-arms-length-purposes-employment-insurance-act.html).
- **Self-employed** treats every dollar earned at the workplace as net
  business income. The estimate includes both portions of CPP or QPP.
  It excludes business expenses, optional EI coverage, GST/HST and instalments.

When both kinds of work occur in a year, pensionable employment uses the
annual exemption and limits first. Self-employment uses the remaining room.
The Canada employment amount applies only to employment income.

## Clock in

Clocking in is optional. Tap **Clock in**. Choose **Shift** to clock in and
out at a workplace, or **Task** for a named assignment. The clock starts as
soon as you tap the sheet's button. Each workplace keeps one shift history,
so clocking in again adds the next shift to it. A history holds up to 500
shifts. The next clock-in, or a shift added by hand, then closes it and starts
a new one with the same rate. Closed histories keep every shift and still count
toward pay. You can use both, along with logged hours, at one workplace.

**Clock in** starts a new shift at zero. **Clock out** saves it and leaves
the workplace ready for the next shift. For an unpaid break, clock out, then
clock in again when you return. The idle row shows the sum of today's hours.
A running overnight shift shows its full elapsed time. After clock-out,
Today includes only the part after local midnight. The full shift stays in
history and earnings.

To add a shift afterward with its clock times, open the shift history and choose
**Log shift**. Enter the start date and choose **Use last shift’s times**
to copy the most recent completed shift's local hours. Check the dates,
times and rate before saving. Overnight shifts carry the end date forward.
The form prevents overlapping entries in the same shift history. If you only
know the total, use Log hours instead.

Use **Stop tracking shifts** only when you no longer work those shifts.
History remains available under **Workplaces → Past work** for that workplace.

## How a task's time counts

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

A workplace's default rate is copied to a new shift history or task. Each tracked session
uses that rate when it starts, even if you change the rate while it runs.
A blank rate records unpaid time. Sessions from older versions use the saved
task rate until you correct them. Changing the task rate preserves that value
on older entries. The app cannot recover previous rates that were never saved.

## Analysis

Timework splits sessions at local midnight on January 1. It calculates earnings
using the actual elapsed time on either side. All time adds the yearly results.
Archived workplaces and ended tasks still count.

[The estimator](../packages/core/src/taxes.ts) applies the selected province
or territory to every year, assuming the person lives and works there for
the full year. Change it in **Account** on the website or **Analysis** on
the phone. For a move, check the CRA's
[residence guidance](https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/personal-address-information/your-province-territory-residence.html).
A profile has one residence, so changes also affect past estimates.

Each calendar year uses its own federal and regional brackets, basic personal
amounts, Canada employment amount, pension and insurance credits, and enhanced
and self-employed pension deductions. The estimate includes CPP or QPP and the
second contribution tier, EI, and Quebec's QPIP, worker deduction and federal
abatement. It also models Ontario's surtax, tax reduction, LIFT credit and health
premium, BC's tax reduction, Manitoba's personal amount phase-out and Yukon's
employment amount.

Use the results for planning. They assume a single filer with only the
recorded income and full-year pension eligibility. They omit family benefits,
other income, additional deductions and credits, some provincial premiums and
territorial payroll taxes, and actual withholding. A tax return or pay stub
can differ. A year without its own tables uses the closest year's: 2027
onward uses 2026 rates, and work before 2025 uses 2025 rates. The Taxes page
and the phone's Analysis say when that happens. Add a year's tables to
`tax-brackets.json` when the CRA publishes them.

Take-home pay is recorded after tax, so Timework estimates the tax that likely
came off it. For each year, it finds the pay before tax that would leave that
take-home amount, treating it as the year's only income the way payroll
withholds. Take-home pay from jobs exempt from EI, or from self-employment, uses
those rules. The full estimate then taxes that pay before tax together with pay
recorded before tax, so the brackets see everything earned. Every screen shows
this one total. Of it:

- **Already taken off** is the estimate for take-home pay alone.
- **Owed** is the rest, from pay recorded before tax. The Taxes page shows it
  in red, and it's what to set aside.

Take-home is the income as logged less what's owed. Income itself isn't raised.
Only the Taxes breakdown, the Budget's gross pay and the money flow add the
estimate back, to show pay before tax. A pay stub or T4 shows what was actually
taken off.

[Annual tables](../packages/core/src/tax-brackets.json) use the CRA's
[2025 rates](https://www.canada.ca/en/revenue-agency/services/tax/individuals/tax-rates-brackets/last-year.html)
and [2026 rates](https://www.canada.ca/en/revenue-agency/services/tax/individuals/tax-rates-brackets/current-year.html)
and Revenu Québec's [income tax rates](https://www.revenuquebec.ca/en/citizens/your-situation/new-residents/the-quebec-tax-system/income-tax-rates/).
Annual rates differ from temporary midyear payroll adjustments.
The [2025 T4127](https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/payroll-deductions-t4127-payroll-deductions-formulas/t4127-jan-120th-edition-effective-january-1-2025/t4127-jan-payroll-deductions-formulas-computer-programs.html),
[January 2026 T4127](https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/payroll-deductions-t4127-payroll-deductions-formulas/t4127-jan-122nd-edition-effective-january-1-2026/t4127-jan-payroll-deductions-formulas-computer-programs.html),
[July 2026 T4127](https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/payroll-deductions-t4127-payroll-deductions-formulas/t4127-jul-123rd-edition-effective-july-1-2026/t4127-jul-payroll-deductions-formulas.html),
[Quebec's 2026 changes](https://www.revenuquebec.ca/en/businesses/source-deductions-and-employer-contributions/employers-principal-changes-for-2027/employers-principal-changes-for-2026-1/)
and [Ontario's LIFT guidance](https://www.ontario.ca/page/low-income-workers-tax-credit)
cover contributions, personal amounts and credits.

## On the website

The website uses the same rules, from
[ledger.ts](../packages/core/src/ledger.ts). It turns every hours entry, timed
session and extra payment into dated lines, so any period can be totalled.
Timed work is split at local midnight. A weekly hours total counts on the
week's Sunday, as in the app. Overview includes the saved week immediately
if that Sunday falls in the selected period. A week ending in January counts
toward the new year. All-time estimates apply each year's rules separately.
`packages/core/tests/ledger.test.ts` checks that
the yearly totals match Analysis in the app.

- **Workplaces** lists each workplace with its totals, and opens one to show
  every hours entry, timed session and extra payment by month. Monthly totals
  come from the same lines as the rest of the site. The overall hourly average
  covers only workplaces with hours in the selected period.
- **Taxes are per person.** In a household view, each member is estimated on
  their own income and the results are added. Income is never pooled.
- **If you keep this pace** divides this year's income by the share of the
  year that has passed, then estimates tax on that full-year amount.
- **Budget income from logged work** averages gross pay over the last three
  full months. Tax is estimated on twelve times that average, then divided by
  twelve. Manually entered budgets keep their saved gross and tax amounts.
- **Household splits** divide each shared cost between members: evenly, in
  proportion to each member's monthly take-home pay (from their own budget),
  or by custom whole percents. Parts are rounded to the cent so they add up to
  the cost exactly. If nobody has a part (no take-home yet, or a custom split
  naming only people who left), the cost is shared evenly.
- **A personal budget in a household** subtracts the person's household share
  (their part of every shared cost) from take-home pay before their own
  spending and savings. Their own categories are only for costs outside the
  household: one with the same name as a household cost (ignoring case and
  spacing) can't be saved, since it would count that money twice. The
  `removeSharedDuplicates` migration cleans up budgets made before this rule.
- **Settle up** compares what each member paid for shared spending in a month
  with their part of it under each item's split. Spending on a removed item
  is shared evenly. The suggested payments are the fewest that even things out.
  Logic in [budget.ts](../packages/core/src/budget.ts).
- **Bank spending against the budget** sorts each transaction into a line:
  first one logged from the bank, then a line named after the payee
  ("Netflix"), then by category. The category is the one the person chose
  for that transaction or for every payment to its payee (Costco as
  Groceries), or else the bank's. A category goes to a line told to count it,
  then a line named after it ("Groceries" or "Other groceries"), then one with
  a similar name ("Food"), then a group. A line counts what its name suggests
  until someone chooses its categories: a shared "Internet and phone" can
  count only Internet, so each person's phone stays in their own budget.
  Choices are sealed like other bank data. Logic in `matchSpending` and
  `lineForCategory` in [bank.ts](../packages/core/src/bank.ts).
- **Money flow** draws the budget: gross pay, then taxes and take-home pay,
  then each category and whatever isn't planned yet. A personal flow shows the
  household share as one stream. The household flow combines members' pay. Percentages are shares of
  gross pay. If the plan spends more than take-home pay, the flow is scaled to
  fit and a warning shows the difference.

## Archive and restore

Archiving clocks out an open shift, pauses the workplace's tasks and hides them from My work. Restore
the workplace to resume work. Permanent deletion is available in Archived.

Export as ZIP includes CSV reports, with a Logged hours.csv and a Tips and
extra pay.csv for each workplace that has entries, and a JSON backup. Import from ZIP validates the JSON and
shows counts before any changes. Merge adds new workplace and timer IDs, and
new logged hours that don't overlap a day you already logged. It adds tips and
extra pay entries whose IDs you don't already have. When a timer already exists, its local sessions stay exactly as they
are. Older backups lack session IDs, so importing those sessions again could
double-count time. Merge also skips running timers under a locally archived
workplace. Replace restores the entire backup after confirmation, including
any running timers with their original start times. Pause timers before
exporting if you want a fixed snapshot.
