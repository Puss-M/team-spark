# ⚠️ ARCHIVE BRANCH — DO NOT DELETE

This branch is **not** the current codebase. The active branch is
[`master`](https://github.com/Puss-M/team-spark/tree/master), which is the
default.

**But this branch must not be deleted.**

It holds features that `master` does not have. The rewrite that produced
`master` dropped five application pages and ~40 components, and those files exist
**only here**:

| Feature | Files only on this branch |
|---|---|
| 3D galaxy view | `src/components/Galaxy3D.tsx` (305 lines), `GalaxyView.tsx` |
| Leaderboard | `src/app/leaderboard/page.tsx`, `src/components/Leaderboard.tsx`, `supabase/multi_leaderboard.sql` |
| Reading club | `src/app/journal/page.tsx`, `src/components/JournalClub.tsx`, `supabase/journal_club.sql` |
| Seminar mode | `src/app/seminar/page.tsx`, `src/components/SeminarMode.tsx` |
| Failure graveyard | `src/app/graveyard/page.tsx`, `src/components/FailureGraveyard.tsx` |
| Prediction market | `src/components/BettingModal.tsx`, `InvestmentPanel.tsx`, `supabase/create_idea_market.sql` |
| Group chat | `src/components/GroupChatView.tsx`, `supabase/create_groups_tables.sql` |

77 files exist only on this branch and nowhere on `master`.

## Why the two branches do not share history

`master` was built as a separate rewrite rather than by branching this one, so
`git merge-base main master` finds nothing. They are two different codebases
that happen to describe the same product. Do not assume "different history"
means "obsolete" — check the file list before deleting anything:

```bash
git diff --diff-filter=D --name-only origin/main master   # files only on main
```

## What to do with it

This branch is kept as the reference implementation of the features above.
`master` has the better foundation (RLS-enforced schema, ports/adapters,
integration tests, four CI gates) but is functionally a subset: one page
instead of six.

The intended path is to **port these features forward onto `master`**, one at a
time, rewriting them against its data layer rather than merging this branch —
its code predates the schema, the auth model and the test setup, so a merge
would produce a large conflict with no working result.

Until that port happens: leave this branch alone.
