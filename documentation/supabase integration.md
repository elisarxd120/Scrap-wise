# Supabase Integration Guide

This guide describes the complete process for replacing the current SQLite storage with Supabase PostgreSQL.

## Current application state

ScrapWise currently uses two SQLite databases:

| Database | Used by | Purpose |
|---|---|---|
| `data.sqlite` | `models/database.js` and most routes | Users, employees, attendance, menu items, main inventory, transactions, POS held orders, waste, alerts, settings, payroll, and audit data |
| `scrapwise.db` | `db.js`, `inventory.js`, `routes/inventory.js`, and `test/inventory.test.js` | A separate legacy/menu inventory system, order records, and stock movements |

This is not two redundant copies of the same database. The schemas are different. Integrating Supabase therefore requires:

1. Selecting one inventory design.
2. Migrating or merging both inventory datasets.
3. Updating every route that references SQLite.
4. Adding PostgreSQL transaction functions for multi-table operations.
5. Retiring `better-sqlite3`, `db.js`, `scrapwise.db`, and `routes/inventory.js` only after verification.

Recommended target: keep the inventory schema in `data.sqlite` as the system inventory and migrate the POS menu and legacy order data into the Supabase POS tables. Do not continue using `scrapwise.db` after migration.

## Architecture

Keep Express as the trusted backend and the existing browser routes unchanged:

```text
Browser
  -> Express routes
  -> Supabase server client
  -> Supabase PostgreSQL

IoT scale
  -> POST /api/waste-readings
  -> Express validates API key and device
  -> Supabase PostgreSQL
```

Do not expose `SUPABASE_SERVICE_ROLE_KEY` in HTML, JavaScript, build output, or public environment variables. The service-role key bypasses Row Level Security and must only be used by trusted server code.

The application also uses its own bcrypt password system and Express sessions. Supabase Auth is optional and is not required for this migration. Keep the existing login/session implementation unless it is migrated deliberately.

## 1. Create the Supabase project

1. Create a project in the Supabase dashboard.
2. Save the database password in a secure password manager.
3. Wait for project provisioning.
4. Open **Project Settings > API** and copy:
   - Project URL
   - `anon` key, if browser-side Supabase features will be used
   - `service_role` secret key

For server-side Express integration, add:

```env
SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVICE_ROLE_SECRET
SESSION_SECRET=use-a-long-random-production-secret
GMAIL_USER=your-gmail-address@gmail.com
GMAIL_APP_PASSWORD=your-gmail-app-password
RESTAURANT_EMAIL=restaurant@example.com
```

Generate a separate session secret:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Never retain the fallback session secret in production.

## 2. Install the Supabase server client

```powershell
npm install @supabase/supabase-js
```

Create `models/supabase.js`:

```js
const { createClient } = require("@supabase/supabase-js");

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error(
    "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured",
  );
}

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  },
);

module.exports = supabase;
```

Do not use this client in browser JavaScript.

## 3. Run the PostgreSQL schema

The following schema covers the active application in `data.sqlite`, including POS menu categories, held orders, and payment details used by checkout.

```sql
create type user_role as enum ('Admin', 'Kitchen Staff', 'POS Staff');
create type user_status as enum ('pending', 'approved', 'declined');
create type employee_status as enum ('active', 'inactive');
create type rate_type as enum ('daily', 'hourly');
create type attendance_status as enum ('present', 'late', 'absent', 'leave');
create type stock_movement_type as enum ('in', 'out');
create type transaction_status as enum ('completed', 'voided');
create type order_type as enum ('dine-in', 'take-out');
create type order_status as enum ('held', 'paid', 'cancelled');
create type payroll_status as enum ('draft', 'approved');

create table public.users (
  id bigint generated always as identity primary key,
  full_name text not null,
  username text not null unique,
  password_hash text not null,
  role user_role not null,
  status user_status not null,
  is_active boolean not null default true,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.employees (
  id bigint generated always as identity primary key,
  employee_id text not null unique,
  full_name text not null,
  position text not null,
  rate numeric(12, 2) not null check (rate >= 0),
  rate_type rate_type not null,
  contact_number text,
  status employee_status not null default 'active',
  date_hired date not null
);

create table public.attendance (
  id bigint generated always as identity primary key,
  employee_id bigint not null references public.employees(id),
  attendance_date date not null,
  time_in time,
  time_out time,
  status attendance_status not null,
  hours_worked numeric(8, 2) not null default 0 check (hours_worked >= 0),
  unique (employee_id, attendance_date)
);

create table public.menu_items (
  id bigint generated always as identity primary key,
  name text not null unique,
  price numeric(12, 2) not null check (price >= 0),
  category text not null default 'ULAM PA!',
  is_available boolean not null default true
);

create table public.inventory_items (
  id bigint generated always as identity primary key,
  name text not null,
  category text not null,
  unit text not null,
  quantity numeric(14, 3) not null default 0 check (quantity >= 0),
  reorder_level numeric(14, 3) not null default 0 check (reorder_level >= 0)
);

create table public.stock_movements (
  id bigint generated always as identity primary key,
  item_id bigint not null references public.inventory_items(id),
  movement_type stock_movement_type not null,
  quantity numeric(14, 3) not null check (quantity > 0),
  movement_date date not null,
  reason text,
  recorded_by bigint references public.users(id),
  created_at timestamptz not null default now()
);

create table public.transactions (
  id bigint generated always as identity primary key,
  transaction_code text not null unique,
  transaction_date timestamptz not null,
  cashier_id bigint references public.users(id),
  subtotal numeric(12, 2) not null default 0 check (subtotal >= 0),
  discount_percentage numeric(5, 2) not null default 0
    check (discount_percentage in (0, 5)),
  discount_name text,
  discount_amount numeric(12, 2) not null default 0 check (discount_amount >= 0),
  service_charge_percentage numeric(5, 2) not null default 0
    check (service_charge_percentage in (0, 3)),
  service_charge_amount numeric(12, 2) not null default 0
    check (service_charge_amount >= 0),
  total numeric(12, 2) not null default 0 check (total >= 0),
  payment_method text not null,
  status transaction_status not null default 'completed',
  void_reason text,
  voided_by bigint references public.users(id),
  voided_at timestamptz,
  order_type order_type,
  table_number text
);

create table public.transaction_items (
  id bigint generated always as identity primary key,
  transaction_id bigint not null
    references public.transactions(id) on delete cascade,
  item_id bigint references public.menu_items(id),
  item_name text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  subtotal numeric(12, 2) not null check (subtotal >= 0)
);

create table public.pos_orders (
  id bigint generated always as identity primary key,
  order_code text not null unique,
  order_date timestamptz not null,
  cashier_id bigint not null references public.users(id),
  order_type order_type not null,
  table_number text,
  total numeric(12, 2) not null default 0 check (total >= 0),
  status order_status not null default 'held',
  paid_transaction_id bigint references public.transactions(id)
);

create table public.pos_order_items (
  id bigint generated always as identity primary key,
  order_id bigint not null
    references public.pos_orders(id) on delete cascade,
  menu_item_id bigint references public.menu_items(id),
  item_name text not null,
  quantity integer not null check (quantity > 0),
  unit_price numeric(12, 2) not null check (unit_price >= 0),
  subtotal numeric(12, 2) not null check (subtotal >= 0)
);

create table public.iot_devices (
  id bigint generated always as identity primary key,
  device_id text not null unique,
  name text not null,
  api_key text not null unique,
  status text not null default 'offline',
  last_reading numeric(14, 3),
  last_received_at timestamptz,
  calibration_date date
);

create table public.waste_logs (
  id bigint generated always as identity primary key,
  device_id text not null,
  weight numeric(14, 3) not null check (weight >= 0),
  recorded_at timestamptz not null,
  processing_status text not null default 'recorded',
  before_weight numeric(14, 3),
  after_weight numeric(14, 3),
  recorded_by bigint references public.users(id),
  created_at timestamptz not null default now()
);

create table public.alerts (
  id bigint generated always as identity primary key,
  alert_type text not null,
  message text not null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.settings (
  key text primary key,
  value text not null
);

create table public.audit_log (
  id bigint generated always as identity primary key,
  user_id bigint references public.users(id),
  action text not null,
  record_type text not null,
  record_id text not null,
  old_value text,
  new_value text,
  created_at timestamptz not null default now()
);

create table public.payroll_records (
  id bigint generated always as identity primary key,
  employee_id bigint not null references public.employees(id),
  cycle_start date not null,
  cycle_end date not null,
  days_worked numeric(8, 2) not null default 0,
  hours_worked numeric(8, 2) not null default 0,
  regular_pay numeric(12, 2) not null default 0,
  gross_pay numeric(12, 2) not null default 0,
  overtime_hours numeric(8, 2) not null default 0,
  overtime_pay numeric(12, 2) not null default 0,
  deductions_json jsonb not null default '{}'::jsonb,
  adjustments numeric(12, 2) not null default 0,
  net_pay numeric(12, 2) not null default 0,
  status payroll_status not null default 'draft',
  approved_by bigint references public.users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (employee_id, cycle_start, cycle_end),
  check (cycle_end >= cycle_start)
);

create table public.schema_migrations (
  migration text primary key,
  applied_at timestamptz not null default now()
);
```

The `schema_migrations` table is optional for the Supabase migration but useful for data-import and application migrations.

## 4. Add indexes

```sql
create index attendance_employee_date_idx
  on public.attendance (employee_id, attendance_date);
create index stock_movements_item_date_idx
  on public.stock_movements (item_id, movement_date desc);
create index stock_movements_recorded_by_idx
  on public.stock_movements (recorded_by);
create index transactions_cashier_status_idx
  on public.transactions (cashier_id, status);
create index transactions_date_idx
  on public.transactions (transaction_date desc);
create index transaction_items_transaction_idx
  on public.transaction_items (transaction_id);
create index pos_orders_cashier_status_idx
  on public.pos_orders (cashier_id, status);
create index pos_order_items_order_idx
  on public.pos_order_items (order_id);
create index waste_logs_recorded_at_idx
  on public.waste_logs (recorded_at desc);
create index waste_logs_device_date_idx
  on public.waste_logs (device_id, recorded_at desc);
create index alerts_unread_idx
  on public.alerts (is_read, created_at desc);
create index audit_log_created_idx
  on public.audit_log (created_at desc);
create index payroll_employee_cycle_idx
  on public.payroll_records (employee_id, cycle_start, cycle_end);
create index inventory_items_category_idx
  on public.inventory_items (category);
create index menu_items_category_idx
  on public.menu_items (category);
create unique index inventory_items_name_lower_idx
  on public.inventory_items (lower(name));
```

## 5. Enable RLS

Enable RLS on every application table:

```sql
alter table public.users enable row level security;
alter table public.employees enable row level security;
alter table public.attendance enable row level security;
alter table public.menu_items enable row level security;
alter table public.inventory_items enable row level security;
alter table public.stock_movements enable row level security;
alter table public.transactions enable row level security;
alter table public.transaction_items enable row level security;
alter table public.pos_orders enable row level security;
alter table public.pos_order_items enable row level security;
alter table public.iot_devices enable row level security;
alter table public.waste_logs enable row level security;
alter table public.alerts enable row level security;
alter table public.settings enable row level security;
alter table public.audit_log enable row level security;
alter table public.payroll_records enable row level security;
alter table public.schema_migrations enable row level security;
```

Do not add permissive anonymous policies. Since Express uses the service-role key, RLS does not affect the server client. Browser JavaScript must continue through Express routes. If Supabase Auth is adopted later, add narrowly scoped role policies and replace the service-role browser architecture completely.

## 6. Prepare production data

Do not import demo users or transactions into production.

Required settings:

```sql
insert into public.settings (key, value) values
  ('waste_capacity_kg', '50'),
  ('waste_warning_percent', '80')
on conflict (key) do update set value = excluded.value;
```

Generate a bcrypt password hash on the server:

```powershell
node -e "console.log(require('bcrypt').hashSync('choose-a-new-password', 10))"
```

Insert the resulting hash into the admin user:

```sql
insert into public.users (
  full_name,
  username,
  password_hash,
  role,
  status,
  is_active,
  must_change_password
) values (
  'Administrator',
  'admin001',
  '$2b$GENERATED_BCRYPT_HASH',
  'Admin',
  'approved',
  true,
  true
);
```

Remove or quarantine sample accounts, employees, menu items, inventory quantities, transactions, waste logs, and alerts before go-live. Existing bcrypt hashes can be copied directly if the migration is not changing passwords.

## 7. Migrate data

### Before migration

1. Stop the application so SQLite is not being updated.
2. Back up `data.sqlite`, `scrapwise.db`, and their WAL/SHM files.
3. Export only approved production records.
4. Decide the surviving inventory items and resolve duplicate names case-insensitively.
5. Define explicit old-SQLite-ID to new-Supabase-ID maps.
6. Record a source row count and a migrated row count for every table.
7. Run the migration into a staging project before production.

### SQLite conversions

- `0`/`1` booleans become `false`/`true`.
- SQLite text timestamps should become ISO timestamps or PostgreSQL `date`/`time` columns as appropriate.
- Prices and totals become `numeric`, not JavaScript floating-point values.
- SQLite `CURRENT_TIMESTAMP` values become `timestamptz`.
- `NULL` should remain `NULL`, except explicit application defaults.
- Menu `category` missing from older databases becomes `ULAM PA!`.
- POS `table_number` missing from older databases becomes `NULL`.
- POS transaction payment details should be persisted when the route is updated.
- `schema_migrations` entries and sample/demo seed rows must not be migrated unless required.

### Recommended migration order

```text
users
employees
attendance
menu_items
inventory_items
stock_movements
transactions
transaction_items
pos_orders
pos_order_items
iot_devices
waste_logs
alerts
settings
audit_log
payroll_records
```

Import through a server-side Node script or CSV staging tables. Do not import directly from browser JavaScript. Preserve ID relationships by inserting parents before children and using ID maps rather than assuming PostgreSQL identities match SQLite IDs.

After explicit-ID imports, update every identity sequence:

```sql
select setval(
  pg_get_serial_sequence('public.users', 'id'),
  coalesce((select max(id) from public.users), 1),
  true
);
```

Repeat for every table that uses `generated always as identity`.

### Legacy `scrapwise.db`

Before migration:

- Merge only real menu and inventory items.
- Map legacy item IDs to `inventory_items.id`.
- Keep stock movement history as `stock_movement_type in ('in', 'out')`.
- Convert legacy `SALE`, `IN`, and `OUT` movements according to the final stock policy.
- Do not import legacy `orders` or `order_items` if Supabase `transactions` and `transaction_items` contain equivalent production sales.
- Verify that quantity balances match `SUM`/opening balance calculations.

## 8. Replace SQLite route calls

The SQLite imports must be removed from these modules:

```text
models/database.js
routes/auth.js
routes/attendance.js
routes/admin.js
routes/pos.js
routes/kitchen.js
routes/inventory.js
index.js
```

Replace:

```js
const db = require("../models/database");
```

with:

```js
const supabase = require("../models/supabase");
```

Some modules need to be deleted or folded into the primary admin/inventory routes:

- `db.js`
- `inventory.js`
- `seed.js`
- `routes/inventory.js`
- `public/admin/inventory.html` and `inventory.js`
- `public/kitchen/inventory.html` and `inventory.js`

Use the same inventory implementation everywhere instead of maintaining both systems.

Every route handler that calls SQLite synchronously must become `async` and await its Supabase operations:

```js
router.post("/example", async (req, res) => {
  const { data, error } = await supabase
    .from("settings")
    .select("key, value");

  if (error) {
    console.error("Supabase settings error:", error);
    return res.status(500).json({ error: "Database operation failed." });
  }

  res.json(data);
});
```

Never send raw PostgreSQL, bcrypt, or Supabase errors to users.

## 9. Use RPC functions for atomic operations

Supabase `.insert()` and `.update()` calls do not make a transaction across separate requests. Move operations that touch multiple tables or inventory quantities into PostgreSQL functions and call them from Express with `rpc()`.

Create RPC functions for at least:

1. `hold_pos_order`
2. `complete_pos_checkout`
3. `complete_held_order_checkout`
4. `cancel_pos_order`
5. `record_waste_reading`
6. `record_stock_movement`
7. `void_transaction`
8. `approve_payroll`
9. `unlock_payroll_cycle`
10. `update_processing_status`

Each function must:

- Lock and re-read affected inventory or order rows.
- Validate quantities and status transitions.
- Update all rows in one transaction.
- Insert audit records when the operation is audited.
- Return the created or updated record for the Express response.
- Raise a clear SQL exception for insufficient stock or invalid state.

Express RPC example:

```js
const { data, error } = await supabase.rpc("record_waste_reading", {
  p_device_id: deviceId,
  p_weight: weight,
  p_recorded_at: receivedAt,
  p_recorded_by: req.session.user?.id ?? null,
});

if (error) {
  console.error("Waste RPC error:", error);
  return res.status(500).json({ error: "Unable to record waste reading." });
}
```

For POS checkout, ensure the RPC persists:

- subtotal
- discount percentage and name
- discount amount
- service-charge percentage
- service-charge amount
- final total
- payment method
- order type
- table number
- transaction lines
- held-order status and paid transaction link

## 10. Convert route behavior

Test the following routes against Supabase:

### Authentication

- `POST /api/login`
- `POST /api/register`
- `POST /api/change-password`
- `POST /api/logout`

### Attendance

- `GET /api/attendance/status`
- `POST /api/attendance/clock`
- All `/admin/api/attendance` routes

### POS

- `GET /pos/api/menu`
- `GET /pos/api/orders`
- `POST /pos/api/orders`
- `POST /pos/api/orders/:id/cancel`
- `POST /pos/api/orders/:id/checkout`
- `POST /pos/api/checkout`
- Legacy `/api/pos/menu` and `/api/pos/order` routes if POS inventory remains reachable

### Admin

- Employees, payroll, users, settings, reports, transactions, waste, alerts, and inventory
- Payslip HTML response
- All audit-log writes

### Kitchen

- Dashboard and alerts
- Stock movements
- Waste loading
- Processing status
- Inventory reads and low-stock checks

## 11. Remove SQLite safely

Only after full staging verification:

```powershell
npm uninstall better-sqlite3
```

Remove or stop loading:

- `models/database.js`
- `db.js`
- `inventory.js`
- `seed.js`
- `routes/inventory.js`
- `scrapwise.db`
- SQLite WAL/SHM files

Keep `data.sqlite` until a final backup and rollback period is complete.

Update `.gitignore` to include:

```gitignore
node_modules/
.env
*.sqlite
*.sqlite-*
*.db
*.db-shm
*.db-wal
.venv/
```

Back up and remove database files from Git history if they were previously committed. Do not commit Supabase keys or passwords.

## 12. Deployment checklist

- Add Supabase variables to the production host.
- Set `NODE_ENV=production`.
- Set a strong `SESSION_SECRET`.
- Add trusted `GMAIL_*` and `RESTAURANT_EMAIL` variables if mail alerts are enabled.
- Use HTTPS.
- Enable RLS and run the schema in the production project.
- Do not expose the service-role key.
- Configure database backups and point-in-time recovery.
- Rotate sample and demo IoT API keys.
- Rotate the seeded admin password.
- Verify all identity sequences.
- Verify row counts and foreign-key integrity.
- Run the entire test suite and targeted POS/waste/payroll tests.
- Test the application with each role.
- Keep an SQLite backup until the rollback window expires.

## 13. Verification

Compare source and target counts:

```sql
select count(*) from public.users;
select count(*) from public.employees;
select count(*) from public.attendance;
select count(*) from public.menu_items;
select count(*) from public.inventory_items;
select count(*) from public.stock_movements;
select count(*) from public.transactions;
select count(*) from public.transaction_items;
select count(*) from public.pos_orders;
select count(*) from public.pos_order_items;
select count(*) from public.iot_devices;
select count(*) from public.waste_logs;
select count(*) from public.alerts;
select count(*) from public.settings;
select count(*) from public.audit_log;
select count(*) from public.payroll_records;
```

Check for orphaned relationships:

```sql
select a.*
from public.attendance a
left join public.employees e on e.id = a.employee_id
where e.id is null;

select ti.*
from public.transaction_items ti
left join public.transactions t on t.id = ti.transaction_id
where t.id is null;

select oi.*
from public.pos_order_items oi
left join public.pos_orders o on o.id = oi.order_id
where o.id is null;

select sm.*
from public.stock_movements sm
left join public.inventory_items i on i.id = sm.item_id
where i.id is null;
```

Check stock balances and reconciliation:

```sql
select
  i.id,
  i.name,
  i.quantity,
  i.reorder_level,
  coalesce(sum(
    case
      when sm.movement_type = 'in' then sm.quantity
      else -sm.quantity
    end
  ), 0) as movement_balance
from public.inventory_items i
left join public.stock_movements sm on sm.item_id = i.id
group by i.id, i.name, i.quantity, i.reorder_level
order by i.name;
```

The migration is complete only when counts, relationships, stock balances, authentication, role access, POS totals, waste alerts, payroll calculations, reports, and receipt totals are verified against the SQLite baseline.
