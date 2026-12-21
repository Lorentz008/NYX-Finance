# NYX Troubleshooting Guide

## Database Connection Refused (`localhost:5432`)
- **Cause**: Local PostgreSQL 16 is stopped.
- **Fix**:
  ```bash
  /opt/homebrew/opt/postgresql@16/bin/pg_ctl -D /opt/homebrew/var/postgresql@16 -l /opt/homebrew/var/log/postgresql@16.log start
  ```

## `LIVE_PROVIDER_NOT_CONFIGURED` (HTTP 503)
- **Cause**: Workspace is set to `LIVE` mode without `PAYMENT_PROVIDER="razorpay"`, `RAZORPAY_KEY_ID`, and `RAZORPAY_KEY_SECRET` configured on the server.
- **Fix**: Switch workspace mode back to `TEST` under **Settings**, or supply valid Razorpay credentials in `.env`.

## `TOO_MANY_ATTEMPTS` on Login
- **Cause**: Brute-force protection triggered after 10 failed attempts in 15 minutes for the email or 30 for the IP.
- **Fix**: Wait 15 minutes or reset password via `/forgot-password`.

## Webhook Delivery Shows `FAILED`
- **Cause**: In production, NYX blocks non-HTTPS or private/loopback webhook target URLs (SSRF protection) or the receiving server returned a non-2xx status.
- **Fix**: Ensure your endpoint uses `https://` in production, inspect the response status in **Webhooks**, and click **Redeliver** once fixed.
