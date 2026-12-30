# Working on Enterlogue

## Branches

| Branch | Purpose | Gets changes from |
| --- | --- | --- |
| `develop` | Daily work, and the version we show | Pull requests from working branches |
| `test` | A version being tested | `develop` |
| `acceptance` | A tested version waiting for sign-off | `test` |
| `main` | Released code | `acceptance` |

Changes move one way: `develop`, `test`, `acceptance`, `main`. Only `develop` is meant to have a running
environment for now.

## Making a change

1. Branch from `develop`. Name it `feat/...`, `fix/...`, `docs/...` or `chore/...`.
2. Open a pull request into `develop`. Do not push to the four branches directly.
3. Merge only when CI is green. CI runs on every pull request and on every push to the four branches.
4. To promote a version, open a pull request from one branch to the next and use a **merge commit**, not a
   squash, so the branches keep a shared history.

Every commit has one author. Never edit a file in `db/migrations`; add a new one.

## The old name

The product was called Qwiklog. The package is now `enterlogue` and settings start with `ENTERLOGUE_`.
If your `.env` is older, rename its settings once (this keeps the values):

```bash
sed -i 's/^QWIKLOG_/ENTERLOGUE_/' .env
```

Your existing local database keeps working, because the address in `.env` still names it. The packaged stack
(`compose.yaml`) now uses new volumes, so data in an old packaged stack is not carried over.

Database roles, functions and the `qwiklog_migrations` table keep the old name. They are created by applied
migrations, which cannot change.
