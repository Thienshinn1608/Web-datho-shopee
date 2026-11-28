# Local acceptance fixtures

These scripts create a fresh SQLite directory under the operating system's temporary directory, start production Next on loopback, and send OTP only to a local SMTP sink that accepts synthetic `example.test` recipients. All SePay callbacks are signed locally with a randomly generated fixture secret. `PAYMENT_SANDBOX=true` produces a non-payable test image, never a bank-scannable QR. The scripts never use an existing running server, production data, real SMTP credentials or banking APIs.

Run `npm run build` first, then:

```powershell
node scripts/qa/acceptance.mjs
node scripts/qa/untrusted-proxy.mjs
node scripts/qa/payment-preflight.mjs
node scripts/qa/webhook-authentication.mjs
node scripts/qa/live-sales-acceptance.mjs
```

The main runner requires port 3100 to be free; the untrusted-proxy runner uses port 3101. `QA_PORT` changes the main port and `QA_BUILD_DIR` selects an existing build directory. Every address remains bound to `127.0.0.1`; there is no remote-base-URL option. Results and sanitized server logs are saved under `docs/qa/`. The temporary database and listeners are closed after each run. A failed assertion makes the runner exit with a failure code.

For a browser acceptance session, retain the main fixture:

```powershell
$env:QA_KEEP_SERVER = 'true'
node scripts/qa/acceptance.mjs
```

Use Ctrl+C in that terminal after browser checks finish. The retained fixture contains only synthetic accounts declared in `sandbox.mjs`; the main customer's password becomes the synthetic reset password during acceptance. The console prints an ephemeral loopback `controlUrl` for the test harness. `GET /mailbox?email=<synthetic-email>` reads a received test OTP; `POST /pay` takes JSON with `amount` and `transferCode` and signs a synthetic callback into that temporary Next server. The control service is outside the application, exposes no signing key, and cannot send money. It is not included in the website's routes or production startup.

`GET /reconciliation` returns only the fixed synthetic browser voucher's stock, candidate reservation mappings and reconciliation audit. It lets browser QA verify the DB side of a map/release action from inside the retained fixture process. The main runner also checks account-lookup ownership, historical guest phone matching, unpaid SSR redaction and empty-phone claim denial using synthetic legacy records.

The main sandbox simulates a trusted reverse proxy to test separate IP buckets and identifier limits. `untrusted-proxy.mjs` verifies the default fail-closed behavior: changing `X-Forwarded-For` and the supplied account identifier does not bypass the shared limit when `TRUST_PROXY_HEADERS` is false.

`payment-preflight.mjs` uses port 3102 and six fixed, intentionally invalid synthetic configurations. It disables payment sandbox mode only for these known broken fixtures, expects HTTP 503 from checkout, renewal and legacy request creation, then reads the temporary DB to prove no order or inventory reservation was written and the cart remains intact. It cannot accept an arbitrary live receiver or webhook credential.

`webhook-authentication.mjs` uses port 3103 with six fixed synthetic authentication configurations. All checkout QR images remain non-payable sandbox images. Existing pending orders must stay pending, inventory reserved and payment/delivery ledgers empty for short or malformed HMAC/API keys, including an invalid HMAC paired with a valid API key. The API-key-only valid fixture also checks successful payment once and replay safety. The unit SMTP fixture separately requires TLS against a plaintext-only loopback server and verifies rejection before any authentication or OTP message is sent; this does not certify external-provider TLS or deliverability.

`live-sales-acceptance.mjs` uses port 3104 with an empty approval allowlist and an intentionally invalid synthetic bank BIN. It seeds a historical pending order before starting Next, then verifies that unverified offers cannot be activated, listed or added to the cart, existing pending orders expose no payment QR, and a signed callback receives HTTP 409 without ledger or delivery writes. This fixed fixture cannot produce a payable live QR or call an external bank.
It also seeds an old pending legacy request without a review fingerprint. New legacy account/service orders must fail with HTTP 409 before writes, owner polling remains readable without exposing payment data, the Admin receipt shows no QR, and a signed legacy callback must leave both legacy and shared payment ledgers empty. Only the fixed payment-preflight fixtures receive a synthetic legacy offer fingerprint, so their intentionally broken payment configuration is still tested at HTTP 503.
Set `QA_KEEP_LIVE_SALES_SERVER=true` only to retain that fixture for LIVE-policy browser checks, then use Ctrl+C or enter a line in its terminal to release listeners and delete its temporary DB. This flag is independent of the main sandbox's `QA_KEEP_SERVER` flag.
