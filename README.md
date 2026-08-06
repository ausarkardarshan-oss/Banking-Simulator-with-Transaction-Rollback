# 🏦 Vaultrix — Banking Simulator with Transaction Rollback

> A full-stack banking simulator featuring ACID-compliant transaction rollback, real-time balance updates, and a premium glassmorphism UI.

---

## 📁 Project Structure

```
java project/
├── backend/                    ← Node.js / Express REST API
│   ├── server.js               ← Main entry point
│   ├── package.json            ← Dependencies
│   ├── database/
│   │   ├── db.js               ← SQLite schema + seed data
│   │   └── vaultrix.db         ← Auto-generated database file
│   └── routes/
│       ├── auth.js             ← Login, Register, Profile, Password
│       ├── customers.js        ← Customer CRUD
│       ├── accounts.js         ← Account CRUD
│       └── transactions.js     ← Deposit, Withdraw, Transfer, Rollback
├── frontend/                   ← HTML / CSS / JS frontend
│   ├── index.html              ← Single page application
│   ├── style.css               ← Main styles (glassmorphism design)
│   ├── responsive.css          ← Mobile responsive overrides
│   └── script.js               ← Full app logic (calls REST API)
├── .gitignore
└── README.md
```

---

## 🚀 Quick Start

### Prerequisites
- [Node.js](https://nodejs.org/) version **18 or higher**

### Installation & Run

```bash
# 1. Navigate to the backend folder
cd backend

# 2. Install dependencies (only needed once)
npm install

# 3. Start the server
node server.js
```

### Open in Browser
```
http://localhost:3000
```

### Demo Credentials
| Field    | Value     |
|----------|-----------|
| Username | `demo`    |
| Password | `demo123` |

---

## 🗄️ Technology Stack

| Layer     | Technology         | Details                              |
|-----------|--------------------|--------------------------------------|
| Frontend  | HTML + CSS + JS    | Glassmorphism UI, Bootstrap 5        |
| Backend   | Node.js + Express  | REST API, session-based auth         |
| Database  | SQLite             | File-based, zero-config, ACID        |
| Auth      | bcryptjs           | Password hashing with bcrypt         |

---

## 🔌 REST API Endpoints

### Authentication
| Method | Endpoint               | Description                  |
|--------|------------------------|------------------------------|
| GET    | `/api/auth/me`         | Get current session user     |
| POST   | `/api/auth/login`      | Login with username/email    |
| POST   | `/api/auth/register`   | Create new user account      |
| POST   | `/api/auth/logout`     | Destroy session              |
| PUT    | `/api/auth/profile`    | Update profile details       |
| PUT    | `/api/auth/password`   | Change password              |

### Customers
| Method | Endpoint               | Description                  |
|--------|------------------------|------------------------------|
| GET    | `/api/customers`       | List all customers           |
| POST   | `/api/customers`       | Create a customer            |
| PUT    | `/api/customers/:id`   | Update a customer            |
| DELETE | `/api/customers/:id`   | Delete a customer            |

### Accounts
| Method | Endpoint               | Description                  |
|--------|------------------------|------------------------------|
| GET    | `/api/accounts`        | List all accounts            |
| POST   | `/api/accounts`        | Create an account            |
| PUT    | `/api/accounts/:id`    | Update an account            |
| DELETE | `/api/accounts/:id`    | Delete an account            |

### Transactions
| Method | Endpoint                         | Description                         |
|--------|----------------------------------|-------------------------------------|
| GET    | `/api/transactions`              | List all transactions (filterable)  |
| POST   | `/api/transactions/deposit`      | Deposit funds into an account       |
| POST   | `/api/transactions/withdraw`     | Withdraw funds (logged if failed)   |
| POST   | `/api/transactions/transfer`     | Atomic transfer between accounts    |
| POST   | `/api/transactions/:id/rollback` | **Atomically reverse a transaction** |

---

## ⚙️ Core Features

### Transaction Rollback (Key Feature)
- Every successful transaction is marked **Eligible for rollback**
- Rollback is performed as a single **SQLite ACID transaction**:
  - Deposit rollback → debits the account
  - Withdraw rollback → credits the account back
  - Transfer rollback → reverses both debit + credit atomically
- After rollback, the transaction is marked **Rolled Back** and removed from the eligible list
- If a rollback fails mid-way, SQLite automatically rolls back the DB change too

### ACID Compliance
All balance mutations (deposit/withdraw/transfer/rollback) use `db.transaction()` from `better-sqlite3`, ensuring:
- **Atomicity** — all steps succeed or none do
- **Consistency** — balances are always correct
- **Isolation** — concurrent requests don't interfere
- **Durability** — SQLite WAL mode ensures data survives crashes

---

## 📊 Database Schema

```sql
users        (id, name, username, email, mobile, password_hash, avatar, created_at)
customers    (id, name, phone, email, address, created_at)
accounts     (id, customer_id, customer_name, type, balance, status, created_at)
transactions (id, type, amount, from_account, to_account, status, rollback_status, created_at)
```

---

## 🧪 Manual Testing Flow

1. Open `http://localhost:3000`
2. Login with `demo / demo123`
3. **Dashboard** → See live stats from the real database
4. **Customers** → Add / edit / delete customer records
5. **Accounts** → Create an account, see it in the DB
6. **Deposit** → Credits balance, creates a transaction record
7. **Withdraw** → Debits balance; if balance insufficient → logs Failed
8. **Transfer** → Atomic debit+credit across two accounts
9. **Rollback** → Reverse any eligible transaction; see balances restored
10. **Refresh the page** → All data persists (SQLite database)

---

## 👨‍💻 Author

**Darshan Ausarkar** — Case Study Submission 2026  
Vaultrix Banking Simulator with Transaction Rollback
