import { createServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHmac, randomBytes, scryptSync } from 'node:crypto';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seedPostgresLegacyFixtures } from './legacy-fixtures.mjs';
import { seedPostgresLiveSalesFixtures } from './live-sales-fixtures.mjs';
import { productSalesFingerprint } from '../../lib/commerce/sales-policy.ts';
import { legacySalesFingerprint } from '../../lib/orders/sales-policy.ts';
import { allocatePostgresSandbox } from './postgres-sandbox.mjs';

export const project = fileURLToPath(new URL('../../', import.meta.url));
export const testPassword = 'Sandbox-password-123!';
export const resetPassword = 'Sandbox-reset-456!';
export const adminPassword = 'Sandbox-admin-789!';
export const fakeReceiver = '0000000000';
export const fakeBank = 'TEST';
export const paymentPreflightProduct = Object.freeze({ slug: 'preflight-fixture', name: 'Synthetic Preflight', description: '', kind: 'digital', fulfillment: 'instant', price: 25000, durationDays: 0, warrantyDays: 7, active: true });

export async function startSmtpSink() {
  const messages = [];
  const rejectRecipients = new Set();
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    socket.write('220 localhost safe acceptance SMTP\r\n');
    let buffer = ''; let inData = false; let lines = []; let recipients = [];
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        const boundary = buffer.indexOf('\r\n'); if (boundary < 0) break;
        const line = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
        if (inData) {
          if (line === '.') {
            const body = lines.join('\r\n');
            messages.push({ recipients, body, code: body.match(/(?:^|\r\n)(\d{6})(?:\r\n|$)/)?.[1] ?? body.match(/>(\d{6})</)?.[1] ?? null });
            inData = false; lines = []; recipients = []; socket.write('250 sandbox accepted\r\n');
          } else lines.push(line.startsWith('..') ? line.slice(1) : line);
        } else if (/^EHLO /i.test(line)) socket.write('250-localhost\r\n250-AUTH PLAIN\r\n250 SIZE 100000\r\n');
        else if (/^AUTH PLAIN /i.test(line)) socket.write('235 sandbox authenticated\r\n');
        else if (/^MAIL FROM:/i.test(line)) { recipients = []; socket.write('250 sender accepted\r\n'); }
        else if (/^RCPT TO:/i.test(line)) {
          const address = line.match(/<([^>]+)>/)?.[1]?.toLowerCase();
          if (!address?.endsWith('@example.test') || rejectRecipients.has(address)) socket.write('550 synthetic recipient rejected\r\n');
          else { recipients.push(address); socket.write('250 recipient accepted\r\n'); }
        } else if (/^DATA$/i.test(line)) { inData = true; socket.write('354 end with dot\r\n'); }
        else if (/^QUIT$/i.test(line)) socket.end('221 goodbye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise((resolveListen, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveListen); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('SMTP loopback listener unavailable');
  return { messages, rejectRecipients, port: address.port, latestCode(email) { return messages.findLast((message) => message.recipients.includes(email))?.code; }, async close() {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolveClose) => server.close(resolveClose));
  } };
}

export async function startSandbox(options = {}) {
  if (options.development !== undefined && typeof options.development !== 'boolean') throw new Error('Invalid development fixture flag');
  const development = options.development === true;
  const invalidPaymentConfigurations = {
    'missing-auth': { SEPAY_WEBHOOK_SECRET: '', SEPAY_API_KEY: '' },
    'invalid-hmac': { SEPAY_WEBHOOK_SECRET: 'short', SEPAY_API_KEY: 'synthetic-api-key-123456' },
    'missing-receiver': { SEPAY_ACCOUNT_NUMBER: '' },
    'invalid-receiver': { SEPAY_ACCOUNT_NUMBER: 'TEST-ONLY' },
    'invalid-bank-bin': { SEPAY_BANK_BIN: '../123' },
    'vietqr-missing-auth': { SEPAY_ENABLED: 'false', SEPAY_WEBHOOK_SECRET: '', SEPAY_API_KEY: '' },
  };
  const webhookAuthConfigurations = {
    'hmac-short': { SEPAY_WEBHOOK_SECRET: 'x', SEPAY_API_KEY: '' },
    'hmac-malformed': { SEPAY_WEBHOOK_SECRET: 'synthetic hmac with forbidden spaces', SEPAY_API_KEY: '' },
    'api-key-short': { SEPAY_WEBHOOK_SECRET: '', SEPAY_API_KEY: 'x' },
    'api-key-malformed': { SEPAY_WEBHOOK_SECRET: '', SEPAY_API_KEY: 'synthetic key with forbidden spaces' },
    'invalid-hmac-valid-api-key': { SEPAY_WEBHOOK_SECRET: 'x', SEPAY_API_KEY: 'synthetic-valid-api-key-123456' },
    'api-key-valid': { SEPAY_WEBHOOK_SECRET: '', SEPAY_API_KEY: 'synthetic-valid-api-key-123456' },
  };
  const paymentFailure = options.invalidPaymentConfiguration;
  if (paymentFailure !== undefined && !Object.hasOwn(invalidPaymentConfigurations, paymentFailure)) throw new Error('Unknown safe payment configuration fixture');
  const webhookAuthFixture = options.webhookAuthFixture;
  if (webhookAuthFixture !== undefined && !Object.hasOwn(webhookAuthConfigurations, webhookAuthFixture)) throw new Error('Unknown safe webhook authentication fixture');
  if (paymentFailure && webhookAuthFixture) throw new Error('Payment fixtures must remain independent');
  const salesReviewFixture = options.salesReviewFixture;
  if (salesReviewFixture !== undefined && salesReviewFixture !== 'unverified') throw new Error('Unknown safe sales-review fixture');
  if (salesReviewFixture && (paymentFailure || webhookAuthFixture)) throw new Error('Sales-review fixtures must remain independent');
  const port = Number(options.port ?? process.env.QA_PORT ?? 3100);
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error('QA_PORT must be an unprivileged local port');
  const probe = createServer();
  await new Promise((resolveListen, reject) => { probe.once('error', reject); probe.listen(port, '127.0.0.1', resolveListen); });
  await new Promise((resolveClose) => probe.close(resolveClose));
  const directory = await mkdtemp(join(tmpdir(), 'webshopee-http-acceptance-'));
  const postgres = await allocatePostgresSandbox().catch(async error => {
    await rm(directory, { recursive: true, force: true });
    throw error;
  });
  const smtp = await startSmtpSink().catch(async error => {
    await postgres.close();
    await rm(directory, { recursive: true, force: true });
    throw error;
  });
  const secret = randomBytes(32).toString('hex');
  const salt = randomBytes(16).toString('hex');
  const env = { ...process.env };
  // Empty values take precedence over Next's .env files. Never inherit real
  // provider credentials, receivers, SMTP hosts or a persistent database.
  for (const name of Object.keys(env)) if (/^(OTP_|SEPAY_|ADMIN_|PRIVACY_|COMMERCE_|LEGACY_|NEXT_PUBLIC_|POSTGRES_)/.test(name)) delete env[name];
  Object.assign(env, {
    NODE_ENV: development ? 'development' : 'production', APP_ENV: development ? 'local' : 'test', RATE_LIMIT_ENABLED: development && options.rateLimitEnabled !== true ? 'false' : 'true', NEXT_TELEMETRY_DISABLED: '1', NEXT_BUILD_DIR: process.env.QA_BUILD_DIR || '.next', DATA_DIR: directory,
    SESSION_SECRET: randomBytes(32).toString('hex'), REFERRAL_IDENTITY_SECRET: randomBytes(32).toString('hex'), PAYMENT_SANDBOX: 'true', TRUST_PROXY_HEADERS: options.trustProxyHeaders === false ? 'false' : 'true',
    COMMERCE_APPROVED_PRODUCT_HASHES: '', LEGACY_APPROVED_SALES_FINGERPRINT: '',
    ADMIN_USERNAME: 'sandbox-admin', ADMIN_PASSWORD_SCRYPT: `${salt}:${scryptSync(adminPassword, salt, 64).toString('hex')}`,
    OTP_SMTP_HOST: '127.0.0.1', OTP_SMTP_PORT: String(smtp.port), OTP_SMTP_USERNAME: 'sandbox', OTP_SMTP_PASSWORD: 'synthetic-only', OTP_SMTP_USE_TLS: 'false', OTP_FROM_EMAIL: 'sender@example.test', OTP_FROM_NAME: 'Acceptance Sandbox',
    SEPAY_ENABLED: 'true', SEPAY_BANK_BIN: '000000', SEPAY_BANK_NAME: fakeBank, SEPAY_ACCOUNT_NUMBER: fakeReceiver, SEPAY_ACCOUNT_NAME: 'SYNTHETIC TEST ONLY', SEPAY_WEBHOOK_SECRET: secret, SEPAY_API_KEY: '',
    PRIVACY_CONTROLLER_NAME: 'Local Acceptance Fixture', PRIVACY_CONTACT_EMAIL: 'privacy@example.test',
    ...postgres.environment,
  });
  // Only known broken synthetic configurations can disable sandbox mode. Every
  // such fixture must fail before a QR or payment order is returned.
  if (paymentFailure) Object.assign(env, { PAYMENT_SANDBOX: 'false', COMMERCE_APPROVED_PRODUCT_HASHES: productSalesFingerprint(paymentPreflightProduct), LEGACY_APPROVED_SALES_FINGERPRINT: legacySalesFingerprint() }, invalidPaymentConfigurations[paymentFailure]);
  if (webhookAuthFixture) Object.assign(env, webhookAuthConfigurations[webhookAuthFixture]);
  if (salesReviewFixture) Object.assign(env, { PAYMENT_SANDBOX: 'false', COMMERCE_APPROVED_PRODUCT_HASHES: '', SEPAY_BANK_BIN: '' });
  const authorized = (rawBody, timestamp = Math.floor(Date.now() / 1000), apiKeyOnly = false) => {
    const signingSecret = env.SEPAY_WEBHOOK_SECRET?.trim();
    return signingSecret && !apiKeyOnly ? { 'x-sepay-timestamp': String(timestamp), 'x-sepay-signature': 'sha256=' + createHmac('sha256', signingSecret).update(`${timestamp}.${rawBody}`).digest('hex') } : { authorization: 'Apikey ' + (env.SEPAY_API_KEY?.trim() || '') };
  };
  let legacyFixtures; let salesReviewFixtures;
  try {
    if (options.legacyMigrationFixture) legacyFixtures = await seedPostgresLegacyFixtures(postgres.pool, { sessionSecret: env.SESSION_SECRET });
    if (salesReviewFixture) salesReviewFixtures = await seedPostgresLiveSalesFixtures(postgres.pool, { sessionSecret: env.SESSION_SECRET });
  }
  catch (error) { await smtp.close(); await postgres.close(); await rm(directory, { recursive: true, force: true }); throw error; }
  const child = spawn(process.execPath, [resolve(project, 'node_modules/next/dist/bin/next'), development ? 'dev' : 'start', ...(development && process.env.QA_DEV_WEBPACK === 'true' ? ['--webpack'] : []), '--hostname', '127.0.0.1', '--port', String(port)], { cwd: project, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let serverLog = ''; let exited = false;
  const appendLog = (chunk) => { serverLog = (serverLog + chunk.toString()).slice(-100000); };
  child.stdout.on('data', appendLog); child.stderr.on('data', appendLog); child.on('exit', () => { exited = true; });
  const exitPromise = new Promise((resolveExit) => child.on('exit', resolveExit));
  const baseUrl = `http://127.0.0.1:${port}`;
  let control;
  const stop = async () => {
    if (!exited) { child.kill(); await Promise.race([exitPromise, new Promise((resolveDelay) => setTimeout(resolveDelay, 5000))]); }
    if (control) await new Promise((resolveClose) => control.close(resolveClose));
    await smtp.close();
    const databaseCleanup = await postgres.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    let dataDirectoryRemoved = false;
    try { await access(directory); }
    catch (error) { if (error.code === 'ENOENT') dataDirectoryRemoved = true; else throw error; }
    return { stoppedAt: new Date().toISOString(), nextPid: child.pid, nextExited: exited, dataDirectory: directory, dataDirectoryRemoved, ...databaseCleanup, smtpClosed: true, controlClosed: !control?.listening };
  };
  try {
    const deadline = Date.now() + 45000;
    for (;;) {
      if (exited) throw new Error('Next sandbox exited before readiness: ' + serverLog.slice(-2000));
      try { const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(2000) }); if (response.ok) break; } catch {}
      if (Date.now() > deadline) throw new Error('Next sandbox readiness timed out: ' + serverLog.slice(-2000));
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
    }
  } catch (error) { await stop(); throw error; }
  // Test-only loopback control is outside the application. It signs synthetic
  // callbacks for this temporary server without disclosing any signing key.
  let nextControlTransaction = 800000000;
  control = createHttpServer(async (request, response) => {
    response.setHeader('content-type', 'application/json'); response.setHeader('cache-control', 'no-store');
    if (request.headers.origin && request.headers.origin !== baseUrl) { response.writeHead(403); response.end('{}'); return; }
    try {
      const url = new URL(request.url || '/', 'http://127.0.0.1');
      if (request.method === 'GET' && url.pathname === '/credential-quarantine' && legacyFixtures?.credentialQuarantine) {
        const fixture = legacyFixtures.credentialQuarantine;
        const sources = (await postgres.pool.query('SELECT source_kind AS "sourceKind",source_id AS "sourceId",request_id AS "requestId",reason FROM legacy_credential_quarantines WHERE source_kind=\'inventory\' AND source_id=ANY($1::text[])',[fixture.sourceIds])).rows;
        const validPlanUnits = Number((await postgres.pool.query("SELECT count(*) AS count FROM account_inventory WHERE plan IN ('phone_only','email_phone_voucher')")).rows[0].count);
        response.writeHead(200); response.end(JSON.stringify({ sourceIds: fixture.sourceIds, sources, validPlanUnits })); return;
      }
      if (request.method === 'GET' && url.pathname === '/reconciliation' && legacyFixtures?.browser) {
        // Fixed synthetic fixture only: no arbitrary database, SQL or secret data.
        const fixture = legacyFixtures.browser;
        const inventory = (await postgres.pool.query('SELECT stock_count AS "stockCount",reserved_count AS "reservedCount" FROM voucher_inventory WHERE voucher=$1',[fixture.voucher])).rows[0];
        const reservations = (await postgres.pool.query('SELECT request_id AS "requestId",state,quantity FROM request_reservations WHERE request_id=ANY($1::uuid[])',[fixture.candidateIds])).rows;
        const audit = (await postgres.pool.query('SELECT held_count AS "heldCount",mapped_count AS "mappedCount",released_count AS "releasedCount",request_ids AS "requestIds" FROM legacy_voucher_reconciliation_audit WHERE voucher=$1 ORDER BY created_at,id',[fixture.voucher])).rows;
        response.writeHead(200); response.end(JSON.stringify({ voucher: fixture.voucher, inventory, reservations, audit })); return;
      }
      if (request.method === 'GET' && url.pathname === '/mailbox') {
        const email = url.searchParams.get('email') || '';
        const code = email.endsWith('@example.test') ? smtp.latestCode(email) : null;
        response.writeHead(code ? 200 : 404); response.end(JSON.stringify({ code: code || null })); return;
      }
      if (request.method === 'POST' && url.pathname === '/pay') {
        let raw = ''; let bytes = 0;
        for await (const chunk of request) { bytes += chunk.length; if (bytes > 4096) throw new Error('Body limit'); raw += chunk.toString(); }
        const payment = JSON.parse(raw);
        if (!Number.isSafeInteger(payment.amount) || payment.amount <= 0 || typeof payment.transferCode !== 'string' || !/^DATHO[A-F0-9]{12}$/.test(payment.transferCode)) { response.writeHead(400); response.end('{}'); return; }
        const payload = JSON.stringify({ id: nextControlTransaction++, transferType: 'in', transferAmount: payment.amount, accountNumber: fakeReceiver, gateway: fakeBank, content: 'SYNTHETIC BROWSER QA ' + payment.transferCode });
        const callback = await fetch(baseUrl + '/api/webhooks/sepay', { method: 'POST', headers: { 'content-type': 'application/json', ...authorized(payload) }, body: payload, signal: AbortSignal.timeout(10000) });
        response.writeHead(callback.status); response.end(await callback.text()); return;
      }
      response.writeHead(404); response.end('{}');
    } catch { response.writeHead(400); response.end('{}'); }
  });
  await new Promise((resolveListen, reject) => { control.once('error', reject); control.listen(0, '127.0.0.1', resolveListen); });
  const controlUrl = `http://127.0.0.1:${control.address().port}`;
  return { baseUrl, controlUrl, directory, smtp, legacyFixtures, salesReviewFixtures, database: { schema: postgres.schema, query: (sql, values) => postgres.pool.query(sql, values), async withClient(callback) { const client = await postgres.pool.connect(); try { return await callback(client); } catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; } finally { client.release(); } } }, pid: child.pid, stop, authorized, log: () => serverLog, signed(rawBody, timestamp = Math.floor(Date.now() / 1000)) {
    return { 'x-sepay-timestamp': String(timestamp), 'x-sepay-signature': 'sha256=' + createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex') };
  } };
}
