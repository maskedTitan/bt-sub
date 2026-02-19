require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const braintree = require('braintree');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── Braintree Gateway ──────────────────────────────────────────────
const gateway = new braintree.BraintreeGateway({
  environment: braintree.Environment.Sandbox,
  merchantId: process.env.BT_MERCHANT_ID,
  publicKey: process.env.BT_PUBLIC_KEY,
  privateKey: process.env.BT_PRIVATE_KEY,
});

// GraphQL endpoint & auth header for direct GraphQL calls
const BT_GRAPHQL_URL = 'https://payments.sandbox.braintree-api.com/graphql';
const BT_AUTH_HEADER =
  'Basic ' +
  Buffer.from(
    `${process.env.BT_PUBLIC_KEY}:${process.env.BT_PRIVATE_KEY}`
  ).toString('base64');

// ─── Helper: call Braintree GraphQL API ──────────────────────────────
async function btGraphQL(query, variables = {}) {
  const res = await fetch(BT_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: BT_AUTH_HEADER,
      'Braintree-Version': '2019-01-01',
    },
    body: JSON.stringify({ query, variables }),
  });
  return res.json();
}

// ─── Routes ──────────────────────────────────────────────────────────

// 1. Generate a client token (needed to initialise Drop-in)
app.get('/api/client-token', async (req, res) => {
  try {
    const response = await gateway.clientToken.generate({});
    res.json({ clientToken: response.clientToken });
  } catch (err) {
    console.error('Client token error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 2. Vault a payment method via GraphQL
app.post('/api/vault-payment-method', async (req, res) => {
  const { paymentMethodNonce, customerId } = req.body;

  const query = `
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
              cardholderName
            }
            ... on PayPalAccountDetails {
              email
            }
          }
        }
        verification {
          status
        }
      }
    }
  `;

  const variables = {
    input: {
      paymentMethodId: paymentMethodNonce,
      ...(customerId && { customerId }),
    },
  };

  try {
    const data = await btGraphQL(query, variables);
    if (data.errors) {
      return res.status(400).json({ errors: data.errors });
    }
    res.json(data.data.vaultPaymentMethod);
  } catch (err) {
    console.error('Vault error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 3. Create subscription (via server SDK – more straightforward for subscriptions)
app.post('/api/create-subscription', async (req, res) => {
  const { paymentMethodToken, planId } = req.body;

  try {
    const result = await gateway.subscription.create({
      paymentMethodToken,
      planId,
    });

    if (result.success) {
      res.json({ subscription: result.subscription });
    } else {
      res.status(400).json({ error: result.message });
    }
  } catch (err) {
    console.error('Subscription create error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 4. Search / list subscriptions via GraphQL
app.post('/api/search-subscriptions', async (req, res) => {
  const query = `
    query SearchSubscriptions($input: TransactionSearchInput!) {
      search {
        transactions(input: $input) {
          edges {
            node {
              id
              amount {
                value
                currencyIsoCode
              }
              status
              createdAt
              paymentMethod {
                details {
                  ... on CreditCardDetails {
                    brandCode
                    last4
                  }
                  ... on PayPalAccountDetails {
                    email
                  }
                }
              }
            }
          }
        }
      }
    }
  `;

  const variables = {
    input: {
      status: { is: 'SUBMITTED_FOR_SETTLEMENT' },
    },
  };

  try {
    const data = await btGraphQL(query, variables);
    if (data.errors) {
      return res.status(400).json({ errors: data.errors });
    }
    res.json(data.data);
  } catch (err) {
    console.error('Search error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 5. Cancel subscription
app.post('/api/cancel-subscription', async (req, res) => {
  const { subscriptionId } = req.body;

  try {
    const result = await gateway.subscription.cancel(subscriptionId);

    if (result.success) {
      res.json({ message: 'Subscription cancelled', subscription: result.subscription });
    } else {
      res.status(400).json({ error: result.message });
    }
  } catch (err) {
    console.error('Cancel error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6. Find subscription by ID
app.get('/api/subscription/:id', async (req, res) => {
  try {
    const subscription = await gateway.subscription.find(req.params.id);
    res.json({ subscription });
  } catch (err) {
    console.error('Find subscription error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 7. List plans (from Braintree Control Panel)
app.get('/api/plans', async (req, res) => {
  try {
    const { plans } = await gateway.plan.all();
    res.json({ plans });
  } catch (err) {
    console.error('Plans error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 8. Charge a single-use payment method via GraphQL
app.post('/api/charge', async (req, res) => {
  const { paymentMethodId, amount } = req.body;

  const query = `
    mutation ChargePaymentMethod($input: ChargePaymentMethodInput!) {
      chargePaymentMethod(input: $input) {
        transaction {
          id
          status
          amount {
            value
            currencyIsoCode
          }
        }
      }
    }
  `;

  const variables = {
    input: {
      paymentMethodId,
      transaction: { amount },
    },
  };

  try {
    const data = await btGraphQL(query, variables);
    if (data.errors) {
      return res.status(400).json({ errors: data.errors });
    }
    res.json(data.data.chargePaymentMethod);
  } catch (err) {
    console.error('Charge error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 9. Create customer via GraphQL (to get a customerId for vaulting)
app.post('/api/create-customer', async (req, res) => {
  const { firstName, lastName, email } = req.body;

  try {
    const result = await gateway.customer.create({
      firstName,
      lastName,
      email,
    });

    if (result.success) {
      res.json({ customer: result.customer });
    } else {
      res.status(400).json({ error: result.message });
    }
  } catch (err) {
    console.error('Customer create error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 10. Create PayPal Billing Agreement via GraphQL
app.post('/api/create-billing-agreement', async (req, res) => {
  const { description, returnUrl, cancelUrl } = req.body;

  const query = `
    mutation CreatePayPalBillingAgreement($input: CreatePayPalBillingAgreementInput!) {
      createPayPalBillingAgreement(input: $input) {
        approvalUrl
        billingAgreementToken
      }
    }
  `;

  const variables = {
    input: {
      returnUrl: returnUrl || `http://localhost:${process.env.PORT || 3000}?ba_approved=true`,
      cancelUrl: cancelUrl || `http://localhost:${process.env.PORT || 3000}?ba_cancelled=true`,
      billingAgreementDescription: description || 'Subscription billing agreement',
      offerPayLater: false,
    },
  };

  try {
    const data = await btGraphQL(query, variables);
    if (data.errors) {
      return res.status(400).json({ errors: data.errors });
    }
    res.json(data.data.createPayPalBillingAgreement);
  } catch (err) {
    console.error('Create billing agreement error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 11. Tokenize an approved PayPal Billing Agreement via GraphQL
app.post('/api/tokenize-billing-agreement', async (req, res) => {
  const { billingAgreementToken } = req.body;

  const query = `
    mutation TokenizePayPalBillingAgreement($input: TokenizePayPalBillingAgreementInput!) {
      tokenizePayPalBillingAgreement(input: $input) {
        paymentMethod {
          id
          usage
          details {
            ... on PayPalAccountDetails {
              email
              payerId
              firstName
              lastName
            }
          }
        }
      }
    }
  `;

  const variables = {
    input: { billingAgreementToken },
  };

  try {
    const data = await btGraphQL(query, variables);
    if (data.errors) {
      return res.status(400).json({ errors: data.errors });
    }
    res.json(data.data.tokenizePayPalBillingAgreement);
  } catch (err) {
    console.error('Tokenize billing agreement error:', err);
    res.status(500).json({ error: err.message });
  }
});

// 12. GraphQL proxy — lets the frontend explorer run arbitrary queries
app.post('/api/graphql-proxy', async (req, res) => {
  const { query, variables } = req.body;
  try {
    const data = await btGraphQL(query, variables);
    res.json(data);
  } catch (err) {
    console.error('GraphQL proxy error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Fallback → serve the SPA
app.get('/{*path}', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── Start ───────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n  🚀  Braintree Subscriptions Demo`);
  console.log(`  ─────────────────────────────────`);
  console.log(`  → http://localhost:${PORT}\n`);
});
