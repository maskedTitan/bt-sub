# Braintree Subscriptions Demo

A full-stack web application showcasing **Braintree Subscriptions** using the **Web JS SDK** (Drop-in UI) and **GraphQL API**.

![Node.js](https://img.shields.io/badge/Node.js-18+-green?logo=node.js)
![Braintree](https://img.shields.io/badge/Braintree-Sandbox-blue?logo=paypal)

## Features

- 🎨 **Premium Dark UI** — Glassmorphism, gradient accents, micro-animations
- 💳 **Braintree Drop-in UI** — PCI-compliant card collection
- 🔄 **Subscription Lifecycle** — Create, look up, and cancel subscriptions
- 📊 **GraphQL Explorer** — Run raw queries/mutations against the Braintree API
- 🏗️ **Vault Payment Methods** — Store cards via the GraphQL `vaultPaymentMethod` mutation
- ⚡ **One-Time Charges** — `chargePaymentMethod` GraphQL mutation
- 📋 **Plan Management** — Fetches plans live from your Braintree Control Panel

## Architecture

```
┌─────────────────────────────────┐
│        Browser (Client)         │
│  ┌───────────┐  ┌────────────┐  │
│  │ Drop-in   │  │  GraphQL   │  │
│  │ UI (SDK)  │  │  Explorer  │  │
│  └─────┬─────┘  └──────┬─────┘  │
│        │nonce          │query    │
└────────┼───────────────┼────────┘
         ▼               ▼
┌─────────────────────────────────┐
│     Express.js  (server.js)     │
│  ┌──────────────────────────┐   │
│  │  Braintree Node SDK      │   │
│  │  + GraphQL Helper        │   │
│  └──────────────────────────┘   │
└────────────────┬────────────────┘
                 ▼
┌─────────────────────────────────┐
│  Braintree Sandbox API          │
│  payments.sandbox.braintree-    │
│  api.com/graphql                │
└─────────────────────────────────┘
```

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Configure credentials

Copy `.env.example` → `.env` and add your Braintree Sandbox credentials:

```bash
cp .env.example .env
```

Get your credentials from: [https://sandbox.braintreegateway.com](https://sandbox.braintreegateway.com)

```env
BT_MERCHANT_ID=your_merchant_id
BT_PUBLIC_KEY=your_public_key
BT_PRIVATE_KEY=your_private_key
```

### 3. (Optional) Create plans in Braintree

To test subscriptions, create at least one plan in the Braintree Control Panel:
**Plans** → **New Plan** → set an ID (e.g. `starter`, `professional`, `enterprise`)

### 4. Run the app

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000)

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/client-token` | Generate a client token for Drop-in |
| `GET` | `/api/plans` | List all plans from Braintree |
| `GET` | `/api/subscription/:id` | Find a subscription by ID |
| `POST` | `/api/create-customer` | Create a new customer |
| `POST` | `/api/vault-payment-method` | Vault a payment method (GraphQL) |
| `POST` | `/api/create-subscription` | Create a subscription |
| `POST` | `/api/cancel-subscription` | Cancel a subscription |
| `POST` | `/api/charge` | One-time charge (GraphQL) |
| `POST` | `/api/search-subscriptions` | Search transactions (GraphQL) |
| `POST` | `/api/graphql-proxy` | Proxy arbitrary GraphQL queries |

## GraphQL Mutations Used

### Vault Payment Method
```graphql
mutation VaultPaymentMethod($input: VaultPaymentMethodInput!) {
  vaultPaymentMethod(input: $input) {
    paymentMethod {
      id
      usage
      details {
        ... on CreditCardDetails {
          brandCode
          last4
          expirationMonth
          expirationYear
        }
      }
    }
    verification { status }
  }
}
```

### Charge Payment Method
```graphql
mutation ChargePaymentMethod($input: ChargePaymentMethodInput!) {
  chargePaymentMethod(input: $input) {
    transaction {
      id
      status
      amount { value currencyIsoCode }
    }
  }
}
```

## Test Cards

| Card Number | Type |
|-------------|------|
| `4111 1111 1111 1111` | Visa |
| `5555 5555 5555 4444` | Mastercard |
| `3782 822463 10005` | Amex |

Use any future expiry and any CVV.

## Tech Stack

- **Backend**: Node.js + Express.js + Braintree Node SDK
- **Frontend**: Vanilla HTML/CSS/JS + Braintree Drop-in UI SDK
- **API**: Braintree GraphQL (`payments.sandbox.braintree-api.com/graphql`)

## License

MIT
