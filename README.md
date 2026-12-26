# 🏦 Vaultrix — Multi-Tenant SaaS Banking Simulator with Transaction Rollback

> A full-stack, multi-tenant SaaS banking simulator featuring ACID-compliant transaction rollback, Super Admin governance, persistent libSQL/Turso sessions, audit logging, CSV statement export, and a glassmorphism UI ready for Vercel serverless deployment.

---

## 📁 Project Structure

```
Banking-Simulator-with-Transaction-Rollback/
├── api/
│   └── index.js                ← Vercel serverless entry point (exports Express app)
├── backend/                    ← Node.js / Express REST API
│   ├── server.js               ← Express app, stats & audit endpoints, static serving
│   ├── package.json            ← Backend dependencies (@libsql/client, express, bcryptjs…)
│   ├── database/
│   │   ├── db.js               ← Turso (libSQL) + local SQLite schema, migrations & ACID txns
│   │   └── vaultrix.db         ← Auto-generated local SQLite DB (ignored in git/Vercel)
│   ├── middleware/
│   │   ├── asyncHandler.js     ← Express 4 async error wrapper
│   │   ├── auth.js             ← Session auth (requireAuth) & Super Admin guard (requireSuperAdmin)
│   │   └── sessionStore.js     ← Persistent libSQL/SQLite session store
│   └── routes/
│       ├── auth.js             ← Login, Register, Forgot/Reset Password, Profile, Avatar, Logout
│       ├── customers.js        ← Tenant-scoped Customer CRUD
│       ├── accounts.js         ← Tenant-scoped Account CRUD
│       ├── transactions.js     ← Deposit, Withdraw, Transfer, Rollback (with balance guards)
│       └── admin.js            ← Super Admin Console APIs (overview, tenants, roles, audit logs)
├── frontend/                   ← HTML / CSS / JS single-page application
│   ├── index.html              ← Interactive auth screen + dashboard + Super Admin & Audit views
│   ├── style.css               ← Glassmorphism styles, dark mode, animations
│   ├── responsive.css          ← Mobile & tablet responsive overrides
│   └── script.js               ← Full frontend logic, CSV export, REST API integration
├── .env.example                ← Environment variable template (Turso + Session Secret)
├── .gitignore
├── .vercelignore
├── package.json                ← Root scripts & Node.js 24.x engine
├── vercel.json                 ← Vercel rewrites, installCommand & serverless bundle config
└── README.md
```

---

## 🚀 Quick Start (Local Development)

### Prerequisites
- [Node.js](https://nodejs.org/) **24.x** (matching `engines.node` in `package.json`)

### Installation & Run

```bash
# 1. Install backend dependencies (from project root)
npm install --prefix backend

# 2. Start the server (uses local file:backend/database/vaultrix.db automatically)
npm start
```

Open in browser:
```
http://localhost:3000
```

> **First-Run Account & Super Admin:** There is no hardcoded demo user. Click **Create account** to register your workspace—the **first registered user** is automatically assigned the **`super_admin`** role, and subsequent sign-ups are standard **`user`** tenants.

---

## ☁️ Deploying to Vercel + Turso (libSQL)

Vaultrix runs natively on **Vercel** using `@libsql/client/web` over HTTP/Hrana with **Turso** for permanent, ACID-compliant cloud SQLite storage:

1. Create a database on [Turso](https://turso.tech) and generate a **Read & Write** auth token.
2. In your Vercel project (**Settings → Environment Variables**), add:
   - `TURSO_DATABASE_URL` — your `libsql://...` database URL
   - `TURSO_AUTH_TOKEN` — your Turso Read & Write token
   - `SESSION_SECRET` — a strong random secret string
3. In **Settings → Build and Deployment → Node.js Version**, select **24.x**.
4. Push to `main` — Vercel uses [vercel.json](vercel.json) and [api/index.js](api/index.js) to serve both `/api/*` and `frontend/`, initializing all Turso tables automatically on the first request.

---

## 🗄️ Technology Stack

| Layer        | Technology                    | Details                                                  |
|--------------|-------------------------------|----------------------------------------------------------|
| Frontend     | HTML + CSS + JS               | Glassmorphism UI, Bootstrap 5, Dark Mode, Multi-language |
| Backend      | Node.js 24 + Express          | REST API, async error handling, Vercel serverless ready  |
| Database     | Turso (libSQL) / SQLite       | `@libsql/client` (Turso in prod, local `vaultrix.db` in dev) |
| Sessions     | `express-session` + libSQL    | Custom `SQLiteSessionStore` persisted in `sessions` table |
| Auth         | `bcryptjs` + `crypto`         | Password hashing, 6-digit OTP password reset, RBAC       |

---

## 🔌 REST API Endpoints

### Authentication (`/api/auth`)
| Method | Endpoint                    | Description                                          |
|--------|-----------------------------|------------------------------------------------------|
| GET    | `/api/auth/me`              | Get current authenticated user (`role`, `status`)    |
| POST   | `/api/auth/login`           | Login with username/email + `rememberMe` (24h / 7d)  |
| POST   | `/api/auth/register`        | Register tenant (first user becomes `super_admin`)   |
| POST   | `/api/auth/logout`          | Destroy session in DB and clear cookie               |
| POST   | `/api/auth/forgot-password` | Verify username + email and issue 15-min 6-digit OTP |
| POST   | `/api/auth/reset-password`  | Validate OTP (max 5 attempts) & reset password       |
| PUT    | `/api/auth/profile`         | Update profile details                               |
| PUT    | `/api/auth/avatar`          | Update profile avatar                                |
| PUT    | `/api/auth/password`        | Change password (authenticated)                      |

### Tenant-Scoped Resources
| Method | Endpoint                         | Description                                  |
|--------|----------------------------------|----------------------------------------------|
| GET    | `/api/stats`                     | Live tenant dashboard metrics                |
| GET    | `/api/audit-logs`                | Tenant activity & security audit trail       |
| GET/POST/PUT/DELETE | `/api/customers`    | Tenant customer CRUD                         |
| GET/POST/PUT/DELETE | `/api/accounts`     | Tenant account CRUD                          |
| GET    | `/api/transactions`              | List tenant transactions (searchable/sorted) |
| POST   | `/api/transactions/deposit`      | Atomic deposit into tenant account           |
| POST   | `/api/transactions/withdraw`     | Atomic withdrawal (logs `Failed` if insufficient) |
| POST   | `/api/transactions/transfer`     | Atomic debit + credit across tenant accounts |
| POST   | `/api/transactions/:id/rollback` | **Atomically reverse a transaction (guarded)** |

### Super Admin (`/api/admin` — requires `role === 'super_admin'`)
| Method | Endpoint                        | Description                                       |
|--------|---------------------------------|---------------------------------------------------|
| GET    | `/api/admin/overview`           | Platform-wide user, account, balance & txn stats  |
| GET    | `/api/admin/users`              | List all tenants with per-tenant counts & balance |
| PATCH  | `/api/admin/users/:id/status`   | Activate or Suspend a tenant user                 |
| PATCH  | `/api/admin/users/:id/role`     | Promote/demote between `user` and `super_admin`   |
| DELETE | `/api/admin/users/:id`          | Delete a tenant and cascade all their records     |
| GET    | `/api/admin/transactions`       | Platform-wide transaction log across tenants      |
| GET    | `/api/admin/audit-logs`         | Platform-wide security & activity audit log       |

---

## ⚙️ Core Features

### Multi-Tenant SaaS & Super Admin Console
- Every customer, account, transaction, stat, and audit log is strictly scoped by `user_id`.
- Cross-tenant resource access returns `404`, and globally unique prefixed IDs (`USR-`, `CUS-`, `AC`, `TXN-`) prevent collisions across tenants.
- **Super Admin Console** provides platform KPIs, tenant suspension/activation, role management, tenant deletion, and platform-wide transaction & audit feeds.

### ACID Transaction Rollback (with Balance Guards)
- Every successful transaction is marked **Eligible** for rollback.
- Rollbacks execute inside a single `db.transaction()` write transaction:
  - **Deposit rollback** → verifies destination account exists & has sufficient balance, then debits it.
  - **Withdraw rollback** → verifies source account exists, then credits it back.
  - **Transfer rollback** → verifies both accounts exist and checks `to_account.balance >= amount` (preventing negative balances) before reversing both debit and credit atomically.

### Interactive Auth, Forgot Password, Audit Trail & CSV Export
- **Interactive Login Screen:** Live 3D tilt rollback preview card (`Try Rollback Undo`), interactive feature pills, dark/light mode toggle, password visibility eye toggles, real-time password strength meter, and 7-day Remember Me.
- **Forgot Password:** 2-step 6-digit verification code flow (`password_resets` table, 15-minute expiry, 5-attempt lockout, and automatic clearing of prior sessions on reset).
- **Audit Log & CSV Export:** Every auth, customer, account, transaction, rollback, and Super Admin action is recorded in `audit_logs` and exportable to CSV alongside filtered Transaction History.

---

## 📊 Database Schema

```sql
users           (id, name, username, email, mobile, password_hash, avatar, role, status, created_at)
customers       (id, user_id, name, phone, email, address, created_at)
accounts        (id, user_id, customer_id, customer_name, type, balance, status, created_at)
transactions    (id, user_id, type, amount, from_account, to_account, status, rollback_status, created_at)
sessions        (sid, sess, expired_at)
audit_logs      (id, user_id, actor_name, action, target, details, created_at)
password_resets (id, user_id, code_hash, expires_at, attempts, used, created_at)
```

---

## 👨‍💻 Author

**Darshan Ausarkar** — Case Study Submission 2026  
Vaultrix — Multi-Tenant Banking Simulator with Transaction Rollback
