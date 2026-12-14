# Deploying Tokay Terminal

## Storage: DATA_DIR must be a persistent disk

The research desk commits a SHA-256 on Solana for every sealed setup. The bytes behind that hash (the research snapshot), agent backtests, paid-setup receipts and agent state are written under `DATA_DIR`:

| Path | Contents |
|---|---|
| `DATA_DIR/backtests/<sha256>.json` | research snapshots and backtests, content-addressed and immutable |
| `DATA_DIR/receipts/<receipt_id>.json` | paid setups (pending, paid or not_charged) with their research |
| `DATA_DIR/agent-state.json` | agent windows and usage counters |

If `DATA_DIR` is unset, it defaults to `./data` inside the app checkout. **On Render that directory is wiped on every deploy and restart.** This happened on 14 Dec 2026: the snapshots behind agent 8's calls 0–7 were lost, while their hashes stayed on-chain.

### Render: persistent disk (recommended)

1. In the web service, open **Disks** and add a disk. Mount path: `/var/data`. 1 GB is plenty: a snapshot is about 4 KB.
2. Set the environment variable `DATA_DIR=/var/data`.
3. Redeploy.

Trade-offs to accept before choosing this:

- A disk is paid (billed per GB per month on top of the instance).
- A service with a disk cannot scale beyond **one instance**.
- Render turns off **zero-downtime deploys** for services with a disk. Each deploy has a short gap while the old instance stops and the new one mounts the disk. The scheduler resumes on start; a seal that was due in the gap runs on the next 30-minute pass.
- The disk lives in one region and is not backed up by default. Snapshot it before risky changes, or copy `backtests/` elsewhere.

The alternative, an object store (S3 or R2), survives anything and allows several instances, but needs new credentials and a new store implementation. It is not built.

### What the code guarantees once the disk is mounted

- Writes are atomic: temporary file, fsync, rename. A crash never leaves a partial snapshot under its final name.
- Snapshots are never overwritten. Every read re-hashes the bytes and treats a mismatch as missing.
- Before sealing, the desk writes the snapshot and reads it back through a fresh read. If that fails, the setup is **not** committed.
- Paid setups write a pending receipt before settlement. See `apps/web/src/lib/paid-flow.ts`.

## Shipped proof archive

`proofs/snapshots/` holds original research snapshots whose bytes were recovered and checked against their on-chain hashes. The app reads it as a **read-only** layer behind `DATA_DIR`: new snapshots are written to `DATA_DIR` only, archived files are never written or overwritten, and every read re-hashes the bytes. The archive survives deploys and restarts, so these proofs stay downloadable even without a disk. It covers only snapshots that existed and verified at recovery time; it is not a substitute for the disk.

## Restoring an original snapshot

A lost snapshot is **never rebuilt** from later prices. Only an exact copy can be restored, and only after it matches the on-chain commitment:

```bash
# dry run: checks the file hash and the on-chain call account, writes nothing
npx tsx scripts/restore-snapshot.ts <sha>.json --call <call account> --dry-run
# restore into the mounted disk (needs explicit approval for production)
npx tsx scripts/restore-snapshot.ts <sha>.json --call <call account> --data-dir /var/data
# or add it to the shipped read-only archive (then commit it)
npx tsx scripts/restore-snapshot.ts <sha>.json --call <call account> --archive proofs/snapshots
```

The script refuses when the file's SHA-256 differs from its name, or when it differs from `backtestHash` in the call account. After writing, it reads the file back intact through a fresh store instance.

## Scheduler

The scheduler (settle every minute, scheduled research rounds every 5 minutes, research every 30 minutes) starts from `instrumentation.ts`. Set `DISABLE_SCHEDULER=1` to run the site with no writers, for example for local review.
