# Dataset Reference

## Structure

Datasets live under `datasets/<version>/`. Each JSON file in the directory
maps directly to an Aerospike **set** with the same name (minus `.json`):

```
datasets/
├── dataset-v1/
│   ├── users.json        → set "users"
│   ├── machines.json     → set "machines"
│   ├── transactions.json → set "transactions"
│   └── telemetry.json    → set "telemetry"
└── dataset-v2/
    ├── users.json
    ├── machines.json
    ├── transactions.json
    └── telemetry.json
```

You can add any number of versions and any number of sets per version.
There is no schema registration — the loader discovers files at runtime.

---

## JSON Schema

### Key extraction

The loader extracts the Aerospike record key from the first field found in
this priority order: `id` → `_id` → `key` → `uuid`.
If none exist, a unique auto-key is generated.

### User object
```json
{
  "id":        "user-1001",
  "name":      "Alice Johnson",
  "email":     "alice.johnson@example.com",
  "role":      "admin",
  "active":    true,
  "createdAt": "2025-01-01T10:00:00Z",
  "lastLogin": "2026-02-15T08:30:00Z",
  "metadata": {
    "department": "Engineering",
    "region":     "Berlin"
  }
}
```

### Machine object
```json
{
  "id":              "machine-2001",
  "location":        "Berlin",
  "status":          "online",
  "model":           "VMX-900",
  "installedAt":     "2024-05-01T00:00:00Z",
  "lastMaintenance": "2025-11-01T00:00:00Z",
  "serialNumber":    "SN-A1B2C3D4",
  "firmwareVersion": "2.3.1"
}
```

### Transaction object
```json
{
  "id":            "txn-3001",
  "machineId":     "machine-2001",
  "userId":        "user-1001",
  "amount":        3.50,
  "currency":      "EUR",
  "timestamp":     "2026-03-10T10:10:10Z",
  "status":        "completed",
  "paymentMethod": "card",
  "reference":     "REF-00A1B2C3D4E5"
}
```

### Telemetry object
```json
{
  "id":           "telemetry-1",
  "machineId":    "machine-2001",
  "temperature":  21.5,
  "cpuLoad":      0.45,
  "memoryUsage":  512,
  "diskUsage":    0.32,
  "networkIn":    1024,
  "networkOut":   2048,
  "errorCount":   0,
  "timestamp":    "2026-03-10T10:10:10Z"
}
```

---

## Included Sample Datasets

| Dataset | Records/set | Total records | Purpose |
|---------|------------|---------------|---------|
| `dataset-v1` | ~100 | ~400 | Quick smoke tests |
| `dataset-v2` | ~500 | ~2,000 | Integration tests |

---

## Generating Large Datasets

```bash
# Inside the repo root
npm run generate-dataset -- --records <total> --dataset <name>

# Examples
npm run generate-dataset -- --records 1000000  --dataset dataset-1m
npm run generate-dataset -- --records 10000000 --dataset dataset-10m
npm run generate-dataset -- --records 100000000 --dataset dataset-100m
```

### Distribution (default split: 15/5/50/30)

| Set | Proportion | Example (1M total) |
|-----|-----------|-------------------|
| users | 15% | 150,000 |
| machines | 5% | 50,000 |
| transactions | 50% | 500,000 |
| telemetry | 30% | 300,000 |

Override with `--split`:
```bash
npm run generate-dataset -- --records 1000000 --dataset custom --split 10,5,60,25
```

### Performance

The generator streams records to disk without holding all of them in memory,
so it can produce 100M+ record files on a machine with limited RAM. Expect
throughput of ~500k–1M records/second depending on disk I/O.

---

## Custom Datasets

Any JSON file that contains an array of objects is valid.
Objects may contain any fields — they are stored as Aerospike bins verbatim.

Nested objects and arrays are stored as `Map` and `List` bins respectively,
which Aerospike supports natively.

**Example — adding a `products` set:**
```bash
# datasets/dataset-v1/products.json
[
  {"id": "prod-1", "name": "Widget A", "price": 9.99, "stock": 100},
  {"id": "prod-2", "name": "Widget B", "price": 19.99, "stock": 50}
]
```

After adding the file, the next reset will automatically populate the
`products` set from this file.
