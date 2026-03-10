# Architecture

## System Overview

`aerospike-qa-reset` is a containerised Node.js 24 / TypeScript service that
provides a REST API and web dashboard for resetting Aerospike QA environments.
It supports two reset strategies: loading JSON datasets and native
snapshot-based backup/restore (no external CLI tools required).

```
+--------------------------------------------------------+
|                     Docker Host                        |
|                                                        |
|  +----------------------+   +----------------------+  |
|  |   qa-reset  :3100    |   |  aerospike  :3000    |  |
|  |                      |   |                      |  |
|  |  +--------------+    |   |  Aerospike CE / EE   |  |
|  |  | Express HTTP |    |   |  Namespace: test     |  |
|  |  +------+-------+    |   |  Namespace: analytics|  |
|  |         |            |   |  Namespace: telemetry|  |
|  |  +------v-------+    |   +----------------------+  |
|  |  |resetController|   |            ^                |
|  |  +------+--------+   |            | aerospike npm  |
|  |         |            |            | client (native)|
|  |  +------v-------+    |            |                |
|  |  | resetService |----+------------+                |
|  |  +------+-------+    |                             |
|  |         |            |                             |
|  |  +------+--------------------+                     |
|  |  | jsonLoader | backupRestore|                     |
|  |  +------+-----+------+-------+                     |
|  |         |            |                             |
|  |  +------v----+  +----v-----------+                 |
|  |  | datasets/ |  | backup/        |                 |
|  |  | *.json    |  | <snap>/*.json  |                 |
|  |  +-----------+  +----------------+                 |
|  |                                                    |
|  |  state/reset-state.json                            |
|  |  state/reset-history.json                          |
|  +----------------------------------------------------+
+--------------------------------------------------------+
```

## Component Interaction

### Request flow

1. **HTTP layer** (`server.ts`, `resetController.ts`) receives a `POST /reset`.
2. **resetService.ts** validates options, acquires a mutex lock, and orchestrates
   the reset workflow.
3. For **JSON mode**: `datasetManager.ts` resolves file paths; `jsonLoader.ts`
   streams and batches records into Aerospike via `aerospikeClient.ts`.
4. For **backup mode**: `backupRestore.ts` uses `aerospikeClient.ts` to scan
   all sets (restore) or write JSON files (backup) -- no CLI tools involved.
5. Throughout the operation, `progressTracker.ts` increments counters and
   persists them so the dashboard can poll `/progress`.
6. On completion or failure, the history is appended to `state/reset-history.json`.

### Concurrency model

- A single boolean lock (`resetLock`) prevents concurrent resets.
- JSON loading uses `p-limit` to cap the number of in-flight Aerospike writes
  to `JSON_CONCURRENCY` (default 50).
- Each write batch contains `JSON_BATCH_SIZE` records (default 1,000).
- The `stream-json` parser provides true streaming so files of 100M+ records
  are processed without loading everything into memory.

## Reset Workflow (step by step)

```
1  Validate options (namespace allowed? dataset/snapshot exists?)
2  Acquire mutex lock
3  Truncate target sets via Aerospike client
   (200ms post-truncate pause for async server-side deletion to settle)
4  [JSON mode]   stream -> batch -> parallel put() with retry
   [Backup mode] read JSON files -> truncate sets -> writeBatchWithRetry()
5  Update progressTracker every N records
6  Ensure secondary indexes (JSON mode: index on "id" bin per set)
7  On success: mark state.status = "completed", append history
8  On failure: mark state.status = "failed",    append history
9  Release mutex lock
```

## Backup / Restore (native implementation)

Backup and restore use only the `aerospike` npm client -- no `asbackup` or
`asrestore` binaries are needed.

**Backup flow:**
1. Call `client.infoAny("sets/<namespace>")` to list non-empty sets.
2. For each set, stream all records via `client.scan().foreach()`.
3. Write each record as `{ "_key": "<userKey>", ...bins }` to a JSON array file.

**Restore flow:**
1. Read all `*.json` files from the snapshot directory.
2. For each file, truncate the set, then call `writeBatchWithRetry()`.

The snapshot format is also the wire format for `GET /backup/:name/download`
and `POST /backup/upload`, making snapshots portable across environments.

## State Machine

```
         +--------+
    -----> idle   <----------------------------+
         +--------+                            |
              | POST /reset                    |
              v                                |
         +---------+    error              +------+
         | running +-----------------------> failed|
         +---------+                       +------+
              | done
              v
         +-----------+
         | completed |
         +-----------+
```

## Key Files

| File | Responsibility |
|------|----------------|
| `server/server.ts` | Express app bootstrap, graceful shutdown |
| `server/config.ts` | Configuration loading and validation |
| `server/logger.ts` | Structured Winston logger |
| `server/aerospikeClient.ts` | Connection pool, put/truncate/scan/index, mock mode |
| `server/resetService.ts` | Orchestration, lock management |
| `server/resetController.ts` | HTTP route handlers |
| `server/jsonLoader.ts` | Streaming JSON to Aerospike loader |
| `server/backupRestore.ts` | Native snapshot backup and restore |
| `server/datasetManager.ts` | Dataset discovery and metadata |
| `server/progressTracker.ts` | In-memory and disk progress tracking |
| `server/stateStore.ts` | Atomic read/write of state JSON files |
| `scripts/generate-dataset.ts` | Large synthetic dataset generator |
| `web/index.html` | Tabbed dashboard shell |
| `web/dashboard.js` | Dashboard logic: tabs, polling, browser, backup UI |
| `web/styles.css` | Dashboard styles |

## Web Dashboard

The dashboard (`web/`) is a vanilla HTML/JS single-page app served as static
files by Express. It communicates with the backend entirely through the REST
API (polling `/progress` every 2 seconds).

**Tabs:**
- **Dashboard** -- stat cards, progress bar, JSON reset controls, dataset upload, activity log
- **Data Browser** -- scan any set, view records, inline editing via `PUT /record`
- **Backup** -- create/upload/download/restore snapshots
- **History** -- last 100 resets with clear option
