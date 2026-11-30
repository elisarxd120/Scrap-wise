# ScrapWise — Codebase Reading (kilocheck v1)

A code-reading / architecture review of the ScrapWise repository at
`C:\Users\Elisar\Documents\ScrapWise`.

## 1. What the project is

ScrapWise (a.k.a. "Scrap-Wise" / "LAHOK Restaurant") is a **server-rendered +
JSON-API restaurant management system** for a single restaurant. It covers four
roles and their modules:

- **Admin** — dashboard, employees, attendance, payroll, inventory, transactions,
  users, settings, IoT devices, waste analytics, reports.
- **Kitchen Staff** — dashboard, stock in/out, inventory, waste loading,
  processing, alerts.
- **POS Staff** — menu management, held orders, checkout, sales summary.
- **IoT scale devices** — post waste weights via an API key.

It is a Node.js/Express monolith backed by **SQLite** (two database files), with
server-side rendered HTML pages plus vanilla-JS front-ends under `public/`.

## 2. Tech stack

| Concern      | Choice |
|--------------|--------|
| Runtime      | Node.js (CommonJS `require`) |
| Web          | Express 5 |
| Sessions     | express-session (cookie `scrapwise.sid`, 8h, httpOnly, sameSite lax) |
| Database     | better-sqlite3 (synchronous), WAL mode, foreign keys ON |
| Auth hashing | bcrypt (cost 10) |
| Email        | nodemailer (Gmail transport) for low-stock alerts |
| Tests        | `node --test` (built-in test runner) + `fetch` against ephemeral servers |
| Config       | dotenv |

Scripts: `start` (`node index.js`), `dev` (`node --watch index.js`), `test`
(`node --test`).

## 3. High-level architecture

```
index.js                 App bootstrap: middleware, static mounts, role gates
routes/
  auth.js        /api      login, register, change-password, logout, IoT waste-readings
  attendance.js  /api      employee clock in/out (kiosk style)
  admin.js       /admin    Admin module (largest file, ~2160 lines)
  pos.js         /pos      POS menu/orders/checkout
  kitchen.js     /kitchen  Kitchen module (stock, waste, processing, alerts)
  inventory.js   /api      Legacy/alternate inventory module (separate DB)
models/database.js       Primary schema + seed data (data.sqlite)
db.js                    Secondary schema (scrapwise.db) for legacy inventory
inventory.js             changeStock / checkLowStock + email alerts (legacy DB)
inventory-alerts.js      refreshLowStockAlert -> alerts table (primary DB)
mailer.js                nodemailer low-stock email
seed.js                  seeds legacy DB sample items
public/                  Front-end (admin/, kitchen/, pos/, login, register, ...)
test/                    node:test suites
```

### Request flow

1. `index.js` installs `express.json`, sessions, then mounts static + routers.
2. `/admin` is guarded twice: an inline middleware in `index.js` **and**
   `requireAdmin` inside `admin.js`.
3. Routers enforce role checks per-module (`requirePos`, `requireKitchenAccess`,
   `requireRoles`).
4. Handlers use synchronous `better-sqlite3` prepared statements, often wrapped
   in `db.transaction(...)` for atomic multi-statement writes.
5. Low-stock side effects run through `refreshLowStockAlert` (primary DB) or
   `checkLowStock` + email (legacy DB).

## 4. Data model (primary DB — `models/database.js`)

Core tables: `users`, `employees`, `attendance`, `menu_items`,
`menu_categories`, `inventory_items`, `stock_movements`, `transactions`,
`transaction_items`, `transaction_inventory_deductions`, `waste_logs`,
`iot_devices`, `alerts`, `settings`, `audit_log`, `payroll_records`,
`pos_orders`, `pos_order_items`, `schema_migrations`.

Notable design points:

- **Idempotent migrations via `CREATE TABLE IF NOT EXISTS` + `PRAGMA
  table_info` column adds.** A `schema_migrations` table gates one-off cleanups
  (e.g. `remove-seeded-employees-v1`).
- **Menu↔inventory linkage**: `inventory_items.menu_item_id` (unique partial
  index) ties a sellable menu item to its stock record. `syncMenuInventory`
  keeps them in sync on menu create/update.
- **Seed data** is inserted only when tables are empty (admin/kitchen users,
  menu items, categories, inventory, sample transactions/waste/alerts).
- A **default admin** (`admin001` / `admin`) and sample kitchen account
  (`kitchen001` / `kitchen`) are created automatically.

## 5. Module summaries

### Auth (`routes/auth.js`)
- Login validates status (`pending`/`declined`/`is_active`) and bcrypt hash.
- Registration limited to Kitchen/POS roles, stored as `pending`.
- `must_change_password` flow for admin-reset temp passwords.
- **`POST /api/waste-readings`** — unauthenticated but API-key + device_id
  gated; writes waste log, updates device, raises capacity alert, refreshes
  low-stock alerts.

### Admin (`routes/admin.js`)
- Dashboard aggregates + 30-day/8-week/12-month order trends.
- Full CRUD for employees, attendance, payroll (compute/approve/unlock),
  inventory, stock movements, transactions (correct/void with inventory
  reversal), users (approve/decline/role/status/reset-password), settings,
  IoT devices (API key regeneration), waste analytics, and CSV/JSON reports.
- Every mutation writes to `audit_log`.
- Inventory-aware transaction correction/void recalculates deductions and
  restocks via `updateTransactionInventory`.

### POS (`routes/pos.js`)
- Menu + category management; categories/menus notify Admin via `alerts`.
- Held orders (`pos_orders`) and direct checkout.
- Checkout computes discount (0/5%) + service charge (0/3%), inserts
  transaction, and **deducts linked inventory atomically** with rollback on
  insufficient stock.

### Kitchen (`routes/kitchen.js`)
- Kiosk clock via attendance; stock in/out restricted to today + own movements.
- Waste loading with capacity-threshold alerts; processing status updates.
- Own `logAudit`, `localDateString`, low-stock helpers.

### Legacy inventory (`routes/inventory.js` + `db.js` + `inventory.js`)
- A **parallel, older inventory subsystem** using a *different* SQLite file
  (`scrapwise.db`) with `type`-based items (`menu`/`condiment`), `orders`/
  `order_items`, and email low-stock alerts. Still mounted at `/api` in
  `index.js`. Tests cover it.

## 6. Tests

- `test/inventory.test.js` — atomic stock change + overselling rollback; POS
  order rollback when one line is out of stock.
- `test/pos-inventory.test.js` — end-to-end: category create notifies admin,
  menu→inventory sync, checkout deducts stock, low-stock alert raised/resolved,
  transaction correction & void restock, held-order checkout, category rename,
  and that `/pos/inventory` is gone (404).

Tests spin up real Express servers on ephemeral ports and clean up DB rows in
`finally` blocks.

## 7. Observations, risks, and inconsistencies

These are factual notes from reading the code, not prescriptions.

1. **Two parallel inventory systems.** `models/database.js` (primary,
   `data.sqlite`) and `db.js`/`inventory.js`/`routes/inventory.js`
   (`scrapwise.db`) both define `inventory_items` and `stock_movements` with
   **different schemas**. `routes/inventory.js` is still mounted in `index.js`.
   This is the single biggest source of confusion.

2. **Duplicate route mounting for `/admin`.** Guarded in `index.js` and again
   via `requireAdmin` in `admin.js` — redundant but harmless.

3. **Two `dashboardForRole` / `escapeHtml` / `localDateString` copies** exist
   across `index.js`, `routes/auth.js`, `routes/admin.js`, `routes/kitchen.js`.

4. **Seeded default credentials** (`admin001`/`admin`, `kitchen001`/`kitchen`)
   are auto-created; `.env.example` ships a placeholder `SESSION_SECRET` with a
   fallback default in `index.js`.

5. **Synchronous DB + async email** in the legacy path (`checkLowStock`) uses a
   `pendingAlerts` in-memory Set to dedupe concurrent alerts.

6. **No linter/typechecker configured** — only `node --test`. Validation is
   manual per-handler.

7. **`better-sqlite3` is a native module** — requires a working build toolchain
   on the target OS (note the committed `.venv/` and `.db-wal`/`.db-shm` files
   in the repo root).

8. **IoT ingestion is API-key only** (no session), which is appropriate for
   devices but means the key in `iot_devices.api_key` is the sole secret.

## 8. Where to start reading

1. `index.js` — wiring and role gates.
2. `models/database.js` — schema + seed truth.
3. `routes/pos.js` — the most complete business flow (menu → order → checkout →
   inventory).
4. `routes/admin.js` — breadth of admin features and audit trail.
5. `test/pos-inventory.test.js` — executable spec of intended behavior.
6. `routes/inventory.js` + `db.js` — understand the legacy split before
   touching inventory.