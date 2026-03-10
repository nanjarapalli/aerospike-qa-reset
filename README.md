# aerospike-qa-reset

Enterprise-grade QA database reset platform for Aerospike.
Resets QA environments in seconds with a single API call or dashboard click.

---

## Overview

`aerospike-qa-reset` gives your team a consistent, fast, and auditable way to
reset Aerospike QA databases. It supports two reset strategies:

- **JSON mode** — stream JSON dataset files directly into Aerospike (100k+ writes/sec)
- **Backup mode** — snapshot and restore a namespace using the native Aerospike Node.js client (no external tools required)

A built-in web dashboard and REST API make it easy to integrate into CI/CD
pipelines, scheduled jobs, or manual QA workflows.

---

## Architecture

See [docs/architecture.md](docs/architecture.md) for the full system design.

```
qa-reset service (Node.js 24)
  ├── Express REST API
  ├── Web dashboard (tabbed HTML/JS)
  ├── Streaming JSON loader (stream-json + p-limit)
  ├── Native backup/restore (aerospike npm client — no CLI tools)
  ├── Data browser with inline record editing
  ├── Progress tracker (polling-friendly)
  └── Reset history (JSON state files)
```

---

## Installation

### Prerequisites

- Docker 24+ and Docker Compose v2
- (optional) Node.js 24+ and npm 10+ for local development

### Clone and start

```bash
git clone https://github.com/your-org/aerospike-qa-reset.git
cd aerospike-qa-reset
docker-compose up --build
```

The dashboard is available at **http://localhost:3100**.

### Local development (without Docker)

```bash
npm install
export AEROSPIKE_HOST=localhost
export MOCK_AEROSPIKE=true   # skip real Aerospike for dev
npm run dev
```

---

## Running with Docker

```bash
# Build and start both Aerospike and the reset service
docker-compose up --build -d

# View logs
docker-compose logs -f qa-reset

# Stop
docker-compose down
```

### Mock mode (no Aerospike required)

```bash
MOCK_AEROSPIKE=true docker-compose up qa-reset
```

---

## Configuration

Configuration is layered: `config/default.json` < environment variables.

| Variable | Default | Description |
|----------|---------|-------------|
| `AEROSPIKE_HOST` | `aerospike` | Aerospike hostname |
| `AEROSPIKE_PORT` | `3000` | Aerospike service port |
| `AEROSPIKE_NAMESPACE` | `test` | Default namespace to reset |
| `RESET_MODE` | `json` | Default mode (`json` or `backup`) |
| `JSON_BATCH_SIZE` | `1000` | Records per write batch |
| `JSON_CONCURRENCY` | `50` | Parallel in-flight batches |
| `SUPPORTED_NAMESPACES` | `test,analytics,telemetry` | Comma-separated allow-list |
| `PORT` | `3000` | HTTP server port (inside container) |
| `LOG_LEVEL` | `info` | Winston log level |
| `MOCK_AEROSPIKE` | `false` | Skip real Aerospike (dev only) |

---

## Reset Modes

### JSON mode

Each JSON file in `datasets/<version>/` is loaded into the matching Aerospike set.
The loader uses a streaming parser and parallel batched writes to achieve
100k+ writes per second.

```bash
curl -X POST http://localhost:3100/reset \
  -H 'Content-Type: application/json' \
  -d '{"dataset":"dataset-v1","mode":"json"}'
```

### Backup mode

Snapshots and restores a namespace entirely via the Aerospike Node.js client.
No external `asbackup` / `asrestore` binaries are required.

Each set in the namespace is scanned and written to a JSON file under
`backup/<snapshotName>/`. Restore reads those files back and rewrites the records.

**Create a snapshot:**
```bash
curl -X POST http://localhost:3100/backup \
  -H 'Content-Type: application/json' \
  -d '{"namespace":"test","snapshotName":"snapshot-v1"}'
```

**Restore from snapshot:**
```bash
curl -X POST http://localhost:3100/reset \
  -H 'Content-Type: application/json' \
  -d '{"dataset":"snapshot-v1","mode":"backup"}'
```

Snapshots can also be downloaded, uploaded, and managed from the **Backup** tab
in the web dashboard.

---

## Using JSON Datasets

### Included datasets

| Dataset | Records/set | Use case |
|---------|------------|----------|
| `dataset-v1` | ~100 | Smoke tests, CI |
| `dataset-v2` | ~500 | Integration tests |

### File → Set mapping

```
datasets/dataset-v1/users.json        → Aerospike set "users"
datasets/dataset-v1/machines.json     → Aerospike set "machines"
datasets/dataset-v1/transactions.json → Aerospike set "transactions"
datasets/dataset-v1/telemetry.json    → Aerospike set "telemetry"
```

### Uploading a dataset via the dashboard

Go to the **Dashboard** tab → **Upload Dataset**. Upload a JSON file with the structure:

```json
{
  "name": "my-dataset",
  "sets": {
    "users":   [{ "id": "u1", ... }],
    "machines": [{ "id": "m1", ... }]
  }
}
```

The dataset immediately appears in the Dataset Version selector.

See [docs/datasets.md](docs/datasets.md) for schemas and conventions.

---

## Using the Dataset Generator

```bash
# Generate 1 million records
npm run generate-dataset -- --records 1000000 --dataset dataset-v3

# Generate 10 million records
npm run generate-dataset -- --records 10000000 --dataset dataset-10m

# Custom distribution (users/machines/transactions/telemetry %)
npm run generate-dataset -- --records 5000000 --dataset custom --split 10,5,60,25
```

See [docs/datasets.md](docs/datasets.md) for full generator documentation.

---

## Web Dashboard

Open **http://localhost:3100** in your browser.

The dashboard has four tabs:

### Dashboard tab
- Stat cards: current mode, dataset, namespace, last reset time
- Live progress bar (auto-refreshes every 2 seconds)
- **Trigger JSON Reset** panel: select dataset version and namespace
- Activity log console
- **Upload Dataset**: upload a JSON envelope file to add a new dataset version

### Data Browser tab
- Select namespace and set, browse up to 100 records
- Inline record editing with type-aware inputs (text, boolean, JSON)
- Changes are written live to Aerospike via `PUT /record`

### Backup tab
- **Create Snapshot**: scan and save all sets in a namespace to disk
- **Upload Snapshot**: upload a previously downloaded `.json` snapshot file
- **Snapshot list**: download or restore any existing snapshot
  - Download saves a single portable JSON file containing all sets
  - Restore triggers a full namespace reset from the snapshot

### History tab
- Table of the last 100 reset operations (time, dataset, mode, records, duration, status)
- **Clear History** button to wipe the history log

---

## API Usage

See [docs/api.md](docs/api.md) for the complete REST API reference.

Quick reference:

| Method | Path | Description |
|--------|------|-------------|
| GET | `/health` | Service health |
| GET | `/status` | Current reset state |
| GET | `/progress` | Live progress (poll every 2s) |
| GET | `/datasets` | Available datasets and snapshots |
| GET | `/history` | Last 100 resets |
| DELETE | `/history` | Clear all history |
| GET | `/config` | Current configuration |
| GET | `/sample` | Browse records from a set |
| PUT | `/record` | Update a single record |
| POST | `/reset` | Trigger a reset |
| POST | `/backup` | Create a snapshot |
| GET | `/backup/:name/download` | Download snapshot as JSON file |
| POST | `/backup/upload` | Upload a snapshot JSON file |
| POST | `/datasets/upload` | Upload a dataset JSON file |

---

## Automation

### Daily reset at 03:00 UTC

```cron
0 3 * * * curl -s -X POST http://qa-reset:3000/reset \
  -H 'Content-Type: application/json' \
  -d '{"dataset":"dataset-v1","mode":"json"}' \
  >> /var/log/qa-reset.log 2>&1
```

### CI integration (GitHub Actions example)

```yaml
- name: Reset QA database
  run: |
    curl -sf -X POST ${{ secrets.QA_RESET_URL }}/reset \
      -H 'Content-Type: application/json' \
      -d '{"dataset":"dataset-v1","mode":"json"}'

    # Wait for completion
    for i in $(seq 1 60); do
      status=$(curl -sf ${{ secrets.QA_RESET_URL }}/progress | jq -r '.status')
      [ "$status" = "completed" ] && exit 0
      [ "$status" = "failed"    ] && exit 1
      sleep 5
    done
    echo "Timeout waiting for reset"
    exit 1
```

---

## Troubleshooting

See [docs/operations.md](docs/operations.md) for the full operations guide.

| Problem | Solution |
|---------|----------|
| `A reset is already in progress` | Wait for current reset or restart the service |
| `Dataset not found` | Check dataset name matches directory under `datasets/` |
| `Aerospike connection refused` | Verify Aerospike is running; use `MOCK_AEROSPIKE=true` for dev |
| `No JSON files found in snapshot` | Create a snapshot first before restoring |
| Slow ingestion | Increase `JSON_CONCURRENCY` and `JSON_BATCH_SIZE` |
| Upload fails with "payload too large" | Increase `JSON_BATCH_SIZE` in `server.ts` (currently 10mb) |

---

## Project Structure

```
aerospike-qa-reset/
├── docker-compose.yml
├── Dockerfile
├── package.json
├── tsconfig.json
├── README.md
├── config/
│   ├── default.json
│   ├── qa.json
│   └── dev.json
├── datasets/
│   ├── dataset-v1/   (users, machines, transactions, telemetry)
│   └── dataset-v2/
├── backup/
│   └── snapshot-v1/  (users.json, machines.json, ...)
├── scripts/
│   └── generate-dataset.ts
├── state/
│   ├── reset-state.json
│   └── reset-history.json
├── server/
│   ├── server.ts
│   ├── config.ts
│   ├── logger.ts
│   ├── resetController.ts
│   ├── resetService.ts
│   ├── datasetManager.ts
│   ├── aerospikeClient.ts
│   ├── jsonLoader.ts
│   ├── backupRestore.ts
│   ├── progressTracker.ts
│   └── stateStore.ts
├── web/
│   ├── index.html
│   ├── dashboard.js
│   └── styles.css
├── docs/
│   ├── architecture.md
│   ├── api.md
│   ├── operations.md
│   └── datasets.md
└── logs/
```
