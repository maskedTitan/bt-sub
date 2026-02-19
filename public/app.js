/* ══════════════════════════════════════════════════════════════
   Braintree PayPal Subscriptions — Client Application
   ══════════════════════════════════════════════════════════════ */

// ─── State ───────────────────────────────────────────────────
let paypalReady = false;
let selectedPlan = null;
let selectedPlanPrice = 0;

// ─── Navigation ──────────────────────────────────────────────
document.querySelectorAll('.nav-link').forEach((btn) => {
    btn.addEventListener('click', () => {
        switchSection(btn.dataset.section);
    });
});

function switchSection(name) {
    document.querySelectorAll('.section').forEach((s) => s.classList.remove('active'));
    document.querySelectorAll('.nav-link').forEach((b) => b.classList.remove('active'));
    const section = document.getElementById(`section-${name}`);
    const navBtn = document.querySelector(`.nav-link[data-section="${name}"]`);
    if (section) section.classList.add('active');
    if (navBtn) navBtn.classList.add('active');

    // Initialize PayPal when visiting checkout for the first time
    if (name === 'checkout' && !paypalReady) {
        initPayPal();
    }
}

// ─── Plan Selection ──────────────────────────────────────────
function selectPlan(planId, price) {
    selectedPlan = planId;
    selectedPlanPrice = price;

    document.getElementById('selected-plan-name').textContent =
        planId.charAt(0).toUpperCase() + planId.slice(1);
    document.getElementById('summary-plan').textContent =
        planId.charAt(0).toUpperCase() + planId.slice(1);
    document.getElementById('summary-total').textContent = `$${price.toFixed(2)}`;

    switchSection('checkout');
    showToast(`Selected ${planId} plan — $${price}/mo`, 'info');
}

window.selectPlan = selectPlan;

// ─── PayPal Checkout Initialization ──────────────────────────
async function initPayPal() {
    const container = document.getElementById('paypal-button-container');

    try {
        // 1. Get client token from server
        const res = await fetch('/api/client-token');
        const { clientToken } = await res.json();

        if (!clientToken) {
            container.innerHTML = '<p class="text-xs text-red-500">Failed to get client token. Check .env credentials.</p>';
            return;
        }

        // 2. Create Braintree client
        const clientInstance = await braintree.client.create({
            authorization: clientToken,
        });

        // 3. Create PayPal Checkout component
        const paypalCheckoutInstance = await braintree.paypalCheckout.create({
            client: clientInstance,
        });

        // 4. Load PayPal SDK (vault mode for billing agreements)
        await paypalCheckoutInstance.loadPayPalSDK({
            vault: true,
        });

        // 5. Clear loading placeholder
        container.innerHTML = '';

        // 6. Render PayPal button
        paypal.Buttons({
            fundingSource: paypal.FUNDING.PAYPAL,
            style: {
                label: 'paypal',
                layout: 'vertical',
                color: 'gold',
                shape: 'rect',
                height: 45,
            },
            createBillingAgreement: () => {
                return paypalCheckoutInstance.createPayment({
                    flow: 'vault', // vault flow = billing agreement
                    billingAgreementDescription: selectedPlan
                        ? `Subscription to ${selectedPlan} plan`
                        : 'Braintree subscription billing agreement',
                    enableShippingAddress: false,
                });
            },
            onApprove: (data) => {
                return paypalCheckoutInstance
                    .tokenizePayment(data)
                    .then((payload) => {
                        handlePayPalApproval(payload);
                    });
            },
            onCancel: () => {
                showToast('PayPal payment cancelled.', 'info');
            },
            onError: (err) => {
                console.error('PayPal button error:', err);
                showToast('PayPal error — see console for details.', 'error');
            },
        }).render('#paypal-button-container');

        paypalReady = true;
    } catch (err) {
        console.error('PayPal init error:', err);
        container.innerHTML = `<p class="text-xs text-red-500">PayPal init failed: ${err.message}</p>`;
        showToast('Could not initialize PayPal.', 'error');
    }
}

// ─── Handle PayPal Approval ──────────────────────────────────
async function handlePayPalApproval(payload) {
    const resultBox = document.getElementById('payment-result');
    resultBox.classList.add('hidden');

    showToast('Processing PayPal payment…', 'info');

    try {
        // Extract PayPal user details from nonce payload
        const ppEmail = payload.details?.email || '';
        const ppFirstName = payload.details?.firstName || 'PayPal';
        const ppLastName = payload.details?.lastName || 'User';

        // 1. Create a Braintree customer
        const customerRes = await fetch('/api/create-customer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                firstName: ppFirstName,
                lastName: ppLastName,
                email: ppEmail,
            }),
        });
        const customerData = await customerRes.json();
        if (!customerRes.ok) throw new Error(customerData.error || 'Failed to create customer');

        // 2. Vault the PayPal billing agreement nonce via GraphQL
        const vaultRes = await fetch('/api/vault-payment-method', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                paymentMethodNonce: payload.nonce,
                customerId: customerData.customer.id,
            }),
        });
        const vaultData = await vaultRes.json();
        if (!vaultRes.ok) {
            throw new Error(
                vaultData.errors
                    ? vaultData.errors.map((e) => e.message).join(', ')
                    : 'Failed to vault payment method'
            );
        }

        const paymentMethodId = vaultData.paymentMethod.id;

        // 3. Create subscription or one-time charge
        if (selectedPlan) {
            const subRes = await fetch('/api/create-subscription', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    paymentMethodToken: paymentMethodId,
                    planId: selectedPlan,
                }),
            });
            const subData = await subRes.json();

            if (subRes.ok && subData.subscription) {
                resultBox.className = 'result-box success';
                resultBox.textContent = JSON.stringify(
                    {
                        message: 'PayPal subscription created!',
                        subscriptionId: subData.subscription.id,
                        status: subData.subscription.status,
                        planId: subData.subscription.planId,
                        firstBillingDate: subData.subscription.firstBillingDate,
                        paypalEmail: ppEmail,
                        paymentMethodId,
                    },
                    null,
                    2
                );
                resultBox.classList.remove('hidden');
                showToast('🎉 PayPal subscription created!', 'success');
            } else {
                // Plan not found in sandbox — fallback to one-time charge
                const chargeRes = await fetch('/api/charge', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        paymentMethodId,
                        amount: selectedPlanPrice.toFixed(2),
                    }),
                });
                const chargeData = await chargeRes.json();

                if (chargeRes.ok) {
                    resultBox.className = 'result-box success';
                    resultBox.textContent = JSON.stringify(
                        {
                            message: 'Plan not found in sandbox — charged via GraphQL instead.',
                            note: 'Create plans in your Braintree Control Panel to use subscriptions.',
                            transaction: chargeData.transaction,
                        },
                        null,
                        2
                    );
                    resultBox.classList.remove('hidden');
                    showToast('💳 PayPal payment charged via GraphQL!', 'success');
                } else {
                    throw new Error(chargeData.error || 'Charge failed');
                }
            }
        } else {
            // No plan selected — one-time charge of $10
            const chargeRes = await fetch('/api/charge', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ paymentMethodId, amount: '10.00' }),
            });
            const chargeData = await chargeRes.json();

            if (chargeRes.ok) {
                resultBox.className = 'result-box success';
                resultBox.textContent = JSON.stringify(
                    {
                        message: 'One-time PayPal charge via GraphQL',
                        transaction: chargeData.transaction,
                        paypalEmail: ppEmail,
                    },
                    null,
                    2
                );
                resultBox.classList.remove('hidden');
                showToast('💳 $10.00 charged via PayPal!', 'success');
            } else {
                throw new Error(chargeData.error || 'Charge failed');
            }
        }
    } catch (err) {
        console.error('Payment error:', err);
        resultBox.className = 'result-box error';
        resultBox.textContent = `Error: ${err.message}`;
        resultBox.classList.remove('hidden');
        showToast(`Payment failed: ${err.message}`, 'error');
    }
}

// ─── Subscription Lookup ─────────────────────────────────────
async function lookupSubscription() {
    const subId = document.getElementById('lookup-sub-id').value.trim();
    if (!subId) {
        showToast('Please enter a subscription ID.', 'error');
        return;
    }

    const detailCard = document.getElementById('subscription-detail');
    const resultBox = document.getElementById('manage-result');
    detailCard.classList.add('hidden');
    resultBox.classList.add('hidden');

    try {
        const res = await fetch(`/api/subscription/${subId}`);
        const data = await res.json();

        if (!res.ok) {
            throw new Error(data.error || 'Subscription not found');
        }

        const sub = data.subscription;
        const statusClass = sub.status ? sub.status.toLowerCase().replace(/ /g, '_') : 'pending';

        detailCard.innerHTML = `
      <h3 class="text-sm font-semibold mb-4">Subscription Details</h3>
      <div class="grid grid-cols-2 gap-4 mb-4">
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">Subscription ID</p>
          <p class="text-sm font-medium font-mono">${sub.id}</p>
        </div>
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">Status</p>
          <span class="status-badge ${statusClass}">${sub.status}</span>
        </div>
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">Plan ID</p>
          <p class="text-sm font-medium">${sub.planId || '—'}</p>
        </div>
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">Price</p>
          <p class="text-sm font-medium">$${sub.price || '—'}</p>
        </div>
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">First Billing Date</p>
          <p class="text-sm">${sub.firstBillingDate || '—'}</p>
        </div>
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">Next Billing Date</p>
          <p class="text-sm">${sub.nextBillingDate || '—'}</p>
        </div>
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">Payment Method Token</p>
          <p class="text-xs font-mono text-gray-600">${sub.paymentMethodToken || '—'}</p>
        </div>
        <div>
          <p class="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-1">Current Billing Cycle</p>
          <p class="text-sm">${sub.currentBillingCycle || '—'}</p>
        </div>
      </div>
      ${sub.status === 'Active'
                ? `<button class="border border-red-200 text-red-600 text-sm font-medium px-4 py-2 rounded-md hover:bg-red-50 transition-colors" onclick="cancelSubscription('${sub.id}')">Cancel Subscription</button>`
                : ''
            }
    `;
        detailCard.classList.remove('hidden');
        showToast('Subscription found!', 'success');
    } catch (err) {
        resultBox.className = 'result-box error';
        resultBox.textContent = `Error: ${err.message}`;
        resultBox.classList.remove('hidden');
        showToast(err.message, 'error');
    }
}

window.lookupSubscription = lookupSubscription;

// ─── Cancel Subscription ─────────────────────────────────────
async function cancelSubscription(subId) {
    if (!confirm('Are you sure you want to cancel this subscription?')) return;

    try {
        const res = await fetch('/api/cancel-subscription', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ subscriptionId: subId }),
        });
        const data = await res.json();

        if (res.ok) {
            showToast('Subscription cancelled.', 'success');
            lookupSubscription(); // refresh
        } else {
            throw new Error(data.error || 'Cancel failed');
        }
    } catch (err) {
        showToast(`Cancel failed: ${err.message}`, 'error');
    }
}

window.cancelSubscription = cancelSubscription;

// ─── GraphQL Explorer ────────────────────────────────────────
const PRESETS = {
    createBillingAgreement: {
        query: `mutation CreatePayPalBillingAgreement($input: CreatePayPalBillingAgreementInput!) {
  createPayPalBillingAgreement(input: $input) {
    approvalUrl
    billingAgreementToken
  }
}`,
        variables: JSON.stringify(
            {
                input: {
                    returnUrl: 'http://localhost:3000?ba_approved=true',
                    cancelUrl: 'http://localhost:3000?ba_cancelled=true',
                    billingAgreementDescription: 'Monthly subscription billing agreement',
                    offerPayLater: false,
                },
            },
            null,
            2
        ),
    },
    tokenizeBillingAgreement: {
        query: `mutation TokenizePayPalBillingAgreement($input: TokenizePayPalBillingAgreementInput!) {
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
}`,
        variables: JSON.stringify(
            {
                input: {
                    billingAgreementToken: 'BA_TOKEN_FROM_APPROVAL',
                },
            },
            null,
            2
        ),
    },
    vaultPaymentMethod: {
        query: `mutation VaultPaymentMethod($input: VaultPaymentMethodInput!) {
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
        ... on PayPalAccountDetails {
          email
        }
      }
    }
    verification {
      status
    }
  }
}`,
        variables: JSON.stringify(
            {
                input: {
                    paymentMethodId: 'PAYMENT_METHOD_NONCE_HERE',
                },
            },
            null,
            2
        ),
    },
    chargePaymentMethod: {
        query: `mutation ChargePaymentMethod($input: ChargePaymentMethodInput!) {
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
}`,
        variables: JSON.stringify(
            {
                input: {
                    paymentMethodId: 'PAYMENT_METHOD_ID_HERE',
                    transaction: {
                        amount: '10.00',
                    },
                },
            },
            null,
            2
        ),
    },
    searchTransactions: {
        query: `query SearchTransactions($input: TransactionSearchInput!) {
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
}`,
        variables: JSON.stringify(
            {
                input: {
                    status: {
                        is: 'SUBMITTED_FOR_SETTLEMENT',
                    },
                },
            },
            null,
            2
        ),
    },
};

// Load initial preset
document.getElementById('gql-query').value = PRESETS.createBillingAgreement.query;
document.getElementById('gql-variables').value = PRESETS.createBillingAgreement.variables;

// Preset chip click handlers
document.querySelectorAll('.chip[data-preset]').forEach((chip) => {
    chip.addEventListener('click', () => {
        document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        const preset = PRESETS[chip.dataset.preset];
        document.getElementById('gql-query').value = preset.query;
        document.getElementById('gql-variables').value = preset.variables;
        document.getElementById('gql-response').textContent = '// Click "Run" to execute the query';
    });
});

// Run query
async function runGraphQLQuery() {
    const queryText = document.getElementById('gql-query').value;
    const variablesText = document.getElementById('gql-variables').value;
    const responseEl = document.getElementById('gql-response');

    responseEl.textContent = '// Running…';
    responseEl.style.color = '#9ca3af';

    try {
        const variables = JSON.parse(variablesText);

        const res = await fetch('/api/graphql-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: queryText, variables }),
        });
        const data = await res.json();

        responseEl.style.color = data.errors ? '#dc2626' : '#16a34a';
        responseEl.textContent = JSON.stringify(data, null, 2);
        showToast(
            data.errors ? 'Query returned errors' : 'Query executed successfully',
            data.errors ? 'error' : 'success'
        );
    } catch (err) {
        responseEl.style.color = '#dc2626';
        responseEl.textContent = `Error: ${err.message}`;
        showToast(err.message, 'error');
    }
}

window.runGraphQLQuery = runGraphQLQuery;

// ─── Load Braintree Plans ────────────────────────────────────
async function loadBraintreePlans() {
    const container = document.getElementById('bt-plans-list');
    try {
        const res = await fetch('/api/plans');
        const data = await res.json();

        if (!res.ok || !data.plans || data.plans.length === 0) {
            container.innerHTML = `
        <div class="col-span-full border border-gray-200 rounded-lg p-6">
          <p class="font-semibold mb-1">No Plans Found</p>
          <p class="text-sm text-gray-500">
            Create plans in your
            <a href="https://sandbox.braintreegateway.com" target="_blank" class="underline">Braintree Control Panel</a>
            to see them here.
          </p>
        </div>
      `;
            return;
        }

        container.innerHTML = data.plans
            .map(
                (plan) => `
        <div class="border border-gray-200 rounded-lg p-5 hover:border-gray-400 transition-colors">
          <p class="font-semibold text-sm">${plan.name || plan.id}</p>
          <p class="text-xs font-mono text-gray-400 mt-1">${plan.id}</p>
          <p class="text-lg font-bold mt-2">$${plan.price} <span class="text-sm font-normal text-gray-400">/ ${plan.billingFrequency || 1} ${plan.billingFrequency === 1 ? 'month' : 'months'}</span></p>
          <p class="text-xs text-gray-400 mt-1">
            ${plan.trialPeriod ? `Trial: ${plan.trialDuration} ${plan.trialDurationUnit}` : 'No trial'}
            ${plan.numberOfBillingCycles ? ` · ${plan.numberOfBillingCycles} cycles` : ' · Ongoing'}
          </p>
          <button class="mt-4 w-full border border-gray-300 rounded-md px-3 py-2 text-sm font-medium hover:bg-gray-50 transition-colors" onclick="selectBraintreePlan('${plan.id}', ${plan.price})">
            Subscribe
          </button>
        </div>
      `
            )
            .join('');
    } catch (err) {
        container.innerHTML = `
      <div class="col-span-full border border-gray-200 rounded-lg p-6">
        <p class="font-semibold mb-1">⚠️ Connection Error</p>
        <p class="text-sm text-gray-500">Could not connect to the Braintree API. Check your <code>.env</code> credentials.</p>
        <p class="text-xs font-mono text-red-500 mt-2">${err.message}</p>
      </div>
    `;
    }
}

function selectBraintreePlan(planId, price) {
    selectedPlan = planId;
    selectedPlanPrice = parseFloat(price);
    document.getElementById('selected-plan-name').textContent = planId;
    document.getElementById('summary-plan').textContent = planId;
    document.getElementById('summary-total').textContent = `$${parseFloat(price).toFixed(2)}`;
    switchSection('checkout');
    showToast(`Selected plan: ${planId}`, 'info');
}

window.selectBraintreePlan = selectBraintreePlan;

// ─── Toast Notifications ─────────────────────────────────────
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
        toast.remove();
    }, 3000);
}

// ─── Boot ────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    loadBraintreePlans();
});
