# REST API Reference

Base URL: `http://localhost:3100` (when running via docker-compose)

All request/response bodies are JSON (`Content-Type: application/json`).
The JSON body size limit is **10 MB**.

---

## GET /health

Returns service health status.

**Response 200**
```json
{
  "status": "ok",
  "aerospike": "connected",
  "timestamp": "2026-03-10T12:00:00.000Z",
  "version": "1.0.0"
}
```

**Response 503** -- Aerospike unreachable
```json
{ "status": "degraded", "aerospike": "unreachable", "timestamp": "..." }
```

---

## GET /status

Returns the current reset state.

**Response 200**
```json
{
  "running": false,
  "progress": 100,
  "dataset": "dataset-v1",
  "mode": "json",
  "recordsProcessed": 400,
  "lastResetTime": "2026-03-10T03:00:00.000Z",
  "status": "completed",
  "locked": false,
  "aerospikeHost": "aerospike",
  "aerospikePort": 3000,
  "namespace": "test",
  "mockMode": false
}
```

Status values: `idle` | `running` | `completed` | `failed`

---

## GET /progress

Returns live reset progress. Poll every 2 seconds during a reset.

**Response 200**
```json
{
  "percent": 75,
  "recordsProcessed": 7500000,
  "totalRecords": 10000000,
  "status": "running",
  "dataset": "dataset-v2",
  "mode": "json"
}
```

---

## GET /datasets

Lists all available datasets and backup snapshots.

**Response 200**
```json
{
  "datasets": [
    {
      "name": "dataset-v1",
      "path": "/app/datasets/dataset-v1",
      "sets": ["users", "machines", "transactions", "telemetry"],
      "version": "dataset-v1",
      "totalFiles": 4
    }
  ],
  "backups": ["snapshot-v1", "snapshot-v2"]
}
```

---

## GET /history

Returns the last 100 reset operations.

**Response 200**
```json
{
  "history": [
    {
      "time": "2026-03-10T03:00:00.000Z",
      "dataset": "dataset-v1",
      "mode": "json",
      "namespace": "test",
      "durationSeconds": 12,
      "status": "success",
      "recordsProcessed": 400
    }
  ],
  "total": 1
}
```

---

## DELETE /history

Clears all reset history.

**Response 200**
```json
{ "ok": true }
```

---

## GET /config

Returns the current server configuration (non-sensitive fields).

**Response 200**
```json
{
  "aerospikeHost": "aerospike",
  "aerospikePort": 3000,
  "namespace": "test",
  "supportedNamespaces": ["test", "analytics", "telemetry"],
  "resetMode": "json",
  "batchSize": 1000,
  "concurrency": 50,
  "mockMode": false
}
```

---

## GET /sample

Scans and returns sample records from an Aerospike set.

**Query parameters**

| Param | Required | Default | Description |
|-------|----------|---------|-------------|
| `set` | yes | -- | Aerospike set name |
| `namespace` | no | configured default | Aerospike namespace |
| `limit` | no | `5` | Max records to return (capped at 100) |

**Example**
```
GET /sample?namespace=test&set=users&limit=20
```

**Response 200**
```json
{
  "namespace": "test",
  "set": "users",
  "count": 2,
  "records": [
    { "_key": "user-1001", "id": "user-1001", "name": "Alice", "role": "admin" },
    { "_key": "user-1002", "id": "user-1002", "name": "Bob",   "role": "user"  }
  ]
}
```

`_key` is the Aerospike user key. All other fields are Aerospike bins.

---

## PUT /record

Updates a single record in Aerospike.

**Request body**
```json
{
  "namespace": "test",
  "set": "users",
  "key": "user-1001",
  "bins": { "name": "Alice Smith", "role": "superadmin" }
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `namespace` | string | no | Defaults to configured namespace |
| `set` | string | yes | Aerospike set name |
| `key` | string | yes | Record user key |
| `bins` | object | yes | Bins to write (merged with existing record) |

**Response 200**
```json
{ "ok": true, "namespace": "test", "set": "users", "key": "user-1001" }
```

---

## POST /reset

Triggers a reset. Returns immediately; the reset runs asynchronously.

**Request body**
```json
{
  "dataset": "dataset-v1",
  "mode": "json",
  "namespace": "test"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `dataset` | string | yes | Dataset name or snapshot name |
| `mode` | string | yes | `json` or `backup` |
| `namespace` | string | no | Aerospike namespace (default: configured value) |

**Response 200** -- reset accepted
```json
{ "message": "Reset started", "dataset": "dataset-v1", "mode": "json", "namespace": "test" }
```

**Response 400** -- validation error
```json
{ "error": "dataset is required" }
```

**Response 409** -- already running
```json
{ "error": "A reset is already in progress" }
```

---

## POST /backup

Creates a native snapshot of all sets in a namespace.
Each set is scanned via the Aerospike Node.js client and written to
`backup/<snapshotName>/<setName>.json`. No external CLI tools required.
Returns immediately; the backup runs asynchronously.

**Request body**
```json
{ "namespace": "test", "snapshotName": "snapshot-v1" }
```

**Response 200**
```json
{ "message": "Backup started", "namespace": "test", "snapshotName": "snapshot-v1" }
```

---

## GET /backup/:name/download

Downloads a snapshot as a single portable JSON file containing all sets.

**Response 200** -- `Content-Disposition: attachment; filename="snapshot-v1.json"`

```json
{
  "type": "aerospike-qa-backup",
  "snapshot": "snapshot-v1",
  "exportedAt": "2026-03-10T12:00:00.000Z",
  "sets": {
    "users":    [{ "_key": "user-1001",    "id": "user-1001",    "name": "Alice" }],
    "machines": [{ "_key": "machine-2001", "id": "machine-2001", "status": "online" }]
  }
}
```

**Response 404** -- snapshot not found
```json
{ "error": "Snapshot \"snapshot-v1\" not found" }
```

---

## POST /backup/upload

Uploads a snapshot file (format from `GET /backup/:name/download`) and saves
it to the backup directory. The snapshot immediately becomes available for
restore via `POST /reset` with `mode: "backup"`.

**Request body**
```json
{
  "snapshot": "snapshot-v1",
  "sets": {
    "users":    [{ "_key": "user-1001",    "id": "user-1001" }],
    "machines": [{ "_key": "machine-2001", "id": "machine-2001" }]
  }
}
```

**Response 200**
```json
{ "ok": true, "snapshot": "snapshot-v1" }
```

---

## POST /datasets/upload

Creates a new dataset version from a JSON envelope. Each key in `sets` becomes
a set file under `datasets/<name>/`.

**Request body**
```json
{
  "name": "my-dataset",
  "sets": {
    "users":    [{ "id": "u1", "name": "Alice" }],
    "machines": [{ "id": "m1", "status": "online" }]
  }
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | yes | Dataset version name (directory name under `datasets/`) |
| `sets` | object | yes | Map of set name to array of records |

**Response 200**
```json
{ "ok": true, "name": "my-dataset" }
```

The dataset immediately appears in `GET /datasets` and can be selected for a JSON reset.

---

## Automation example

Daily reset at 03:00 UTC via cron:

```cron
0 3 * * * curl -s -X POST http://qa-reset:3000/reset \
  -H 'Content-Type: application/json' \
  -d '{"dataset":"dataset-v1","mode":"json"}' >> /var/log/qa-reset-cron.log 2>&1
```
