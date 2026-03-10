# Operations Guide

## Adding a New Dataset

### Option 1: Drop files on disk

1. Create a new directory under `datasets/`:
   ```
   datasets/dataset-v3/
   ```

2. Add JSON files -- each filename maps to an Aerospike **set**:
   ```
   datasets/dataset-v3/users.json
   datasets/dataset-v3/machines.json
   datasets/dataset-v3/transactions.json
   datasets/dataset-v3/telemetry.json
   ```

3. Each file must contain a JSON array of objects with an `id` field:
   ```json
   [
     {"id": "user-1001", "name": "Alice", ...},
     {"id": "user-1002", "name": "Bob",   ...}
   ]
   ```

4. No restart required -- datasets are discovered at reset time.

5. Verify the dataset appears in the API:
   ```bash
   curl http://localhost:3100/datasets
   ```

### Option 2: Upload via dashboard or API

Go to **Dashboard tab > Upload Dataset**, or POST directly:

```bash
curl -X POST http://localhost:3100/datasets/upload \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "dataset-v3",
    "sets": {
      "users":    [{"id": "u1", "name": "Alice"}],
      "machines": [{"id": "m1", "status": "online"}]
    }
  }'
```

The dataset immediately appears in `GET /datasets` with no restart.

---

## Generating Large Datasets

Use the bundled generator script:

```bash
# 1 million records
npm run generate-dataset -- --records 1000000 --dataset dataset-v3

# 10 million records with custom split
npm run generate-dataset -- \
  --records 10000000 \
  --dataset dataset-large \
  --split 15,5,50,30

# Custom output directory
npm run generate-dataset -- \
  --records 500000 \
  --dataset my-dataset \
  --output /data/datasets
```

The `--split` flag is four percentages: `users,machines,transactions,telemetry`.

---

## Working with Snapshots

Snapshots use the native Aerospike Node.js client -- no `asbackup` / `asrestore`
binaries required.

### Create a snapshot

Via the dashboard: **Backup tab > Create Snapshot**.

Via the API:
```bash
curl -X POST http://localhost:3100/backup \
  -H 'Content-Type: application/json' \
  -d '{"namespace":"test","snapshotName":"snapshot-v1"}'
```

Files are written to `backup/snapshot-v1/<setName>.json`.

### Restore a snapshot

Via the dashboard: **Backup tab > Snapshots list > Restore**.

Via the API:
```bash
curl -X POST http://localhost:3100/reset \
  -H 'Content-Type: application/json' \
  -d '{"dataset":"snapshot-v1","mode":"backup"}'
```

### Download a snapshot

Snapshots are portable JSON files. Download from the dashboard (**Backup tab > Download**)
or directly:

```bash
curl -O http://localhost:3100/backup/snapshot-v1/download
```

### Upload a snapshot

Upload a previously downloaded snapshot to any environment via the dashboard
(**Backup tab > Upload Snapshot**) or the API:

```bash
curl -X POST http://localhost:3100/backup/upload \
  -H 'Content-Type: application/json' \
  -d @snapshot-v1.json
```

---

## Changing Reset Mode Per-request

Pass `mode` in the POST body:
```bash
# JSON reset
curl -X POST http://localhost:3100/reset \
  -H 'Content-Type: application/json' \
  -d '{"dataset":"dataset-v1","mode":"json"}'

# Backup restore
curl -X POST http://localhost:3100/reset \
  -H 'Content-Type: application/json' \
  -d '{"dataset":"snapshot-v1","mode":"backup"}'
```

---

## Adding a Namespace

1. Edit `config/default.json`:
   ```json
   {
     "SUPPORTED_NAMESPACES": ["test", "analytics", "telemetry", "my-new-ns"]
   }
   ```

2. Or set the environment variable:
   ```
   SUPPORTED_NAMESPACES=test,analytics,telemetry,my-new-ns
   ```

3. Restart the service:
   ```bash
   docker-compose restart qa-reset
   ```

---

## Monitoring Logs

### Follow live logs
```bash
docker-compose logs -f qa-reset
```

### Log files (inside container / mounted volume)
| File | Contents |
|------|----------|
| `logs/combined.log` | All log entries (JSON) |
| `logs/error.log` | Error-level only |

### Parse with jq
```bash
tail -f logs/combined.log | jq '.message'
```

---

## Scaling Ingestion

To increase throughput beyond 100k writes/second:

1. **Increase concurrency** (more parallel Aerospike connections):
   ```
   JSON_CONCURRENCY=200
   ```
   Be mindful of Aerospike server connection limits.

2. **Increase batch size** (fewer round-trips):
   ```
   JSON_BATCH_SIZE=5000
   ```
   Larger batches improve throughput but increase retry cost on failure.

3. **Horizontal scaling** -- if resetting multiple namespaces, run separate
   qa-reset containers pointing at the same Aerospike cluster.

4. **Aerospike tuning** -- ensure `proto-fd-max` and service threads are
   configured for high-throughput workloads.

---

## Troubleshooting

### Reset appears stuck

Check the lock and status:
```bash
curl http://localhost:3100/status
```
If `running: true` but no progress for >5 minutes, the service may have crashed.
Restart to release the lock:
```bash
docker-compose restart qa-reset
```

### Aerospike connection refused

```bash
# Check Aerospike is healthy
docker-compose ps aerospike
curl http://localhost:3100/health

# Enable mock mode for testing without Aerospike
MOCK_AEROSPIKE=true docker-compose up qa-reset
```

### No JSON files found in snapshot

The snapshot directory exists but has no data -- it was created by a failed
backup or was never populated. Create a new snapshot first:

```bash
curl -X POST http://localhost:3100/backup \
  -H 'Content-Type: application/json' \
  -d '{"namespace":"test","snapshotName":"snapshot-v1"}'
```

Then verify files exist:
```bash
ls backup/snapshot-v1/
# users.json  machines.json  transactions.json  telemetry.json
```

### Dataset not found

Ensure the dataset directory name matches exactly what you pass in the request:
```bash
ls datasets/
# dataset-v1  dataset-v2

curl -X POST http://localhost:3100/reset \
  -d '{"dataset":"dataset-v1","mode":"json"}'
#                ^^^^^^^^^^^  must match directory name
```

### Upload rejected with payload too large

The default JSON body limit is 10 MB. For very large snapshots, increase the
limit in `server/server.ts`:
```typescript
app.use(express.json({ limit: '50mb' }));
```
Then rebuild the container.
