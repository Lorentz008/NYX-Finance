# NYX Payment Providers Guide (TEST Mode & LIVE Razorpay)

## 1. TEST Mode (`MockPaymentProvider`)
- Default configuration: `PAYMENT_PROVIDER="mock"`.
- Simulates orders, captured/authorized/failed/cancelled payments, two-step captures, full/partial refunds, payment links, settlements, and signed webhooks.
- All simulated records are flagged `isSimulated: true` and displayed with `TEST` badges.

## 2. LIVE Mode (Official Razorpay REST API v1)
NYX implements `RazorpayProvider` in `src/lib/payment-engine/razorpay-provider.ts` using Razorpay's official REST API:
- `POST https://api.razorpay.com/v1/orders`
- `GET https://api.razorpay.com/v1/payments/{id}`
- `POST https://api.razorpay.com/v1/payments/{id}/capture`
- `POST https://api.razorpay.com/v1/payments/{id}/refund`

### Required Credentials & Onboarding
Before switching any organization to `LIVE` mode:
1. Complete Razorpay merchant onboarding and KYC approval.
2. Obtain `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` from the Razorpay Dashboard.
3. Set in your server environment:
   ```env
   PAYMENT_PROVIDER="razorpay"
   RAZORPAY_KEY_ID="rzp_live_..."
   RAZORPAY_KEY_SECRET="..."
   RAZORPAY_WEBHOOK_SECRET="..."
   ```
4. Configure Razorpay Webhook URL to `https://your-domain.com/api/webhooks/razorpay` subscribing to `payment.captured`, `payment.failed`, and `refund.processed`.
5. NYX verifies Checkout signatures via `POST /api/v1/payments/razorpay/verify` and webhook signatures via `X-Razorpay-Signature` with duplicate event deduplication (`IncomingProviderEvent`).

> Without valid Razorpay credentials, LIVE mode fails closed (`503 LIVE_PROVIDER_NOT_CONFIGURED`) and never simulates or fakes live transactions.
