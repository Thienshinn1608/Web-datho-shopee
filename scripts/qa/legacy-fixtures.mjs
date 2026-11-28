import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { encryptAccounts } from '../../lib/orders/account-delivery.ts';
import { inventoryAccountDigest } from '../../lib/orders/credential-registry.ts';
import { withPostgresTransaction } from '../../lib/storage/postgres.ts';

/** Create only historical synthetic records in a newly allocated QA directory. */
export function seedLegacyMigrationFixtures(directory, { sessionSecret }) {
  const location = resolve(directory);
  assert.ok(location.startsWith(resolve(tmpdir()) + sep) && basename(location).startsWith('webshopee-http-acceptance-'));
  assert.ok(typeof sessionSecret === 'string' && sessionSecret.length >= 32);
  const db = new DatabaseSync(join(directory, 'requests.sqlite'));
  const timestamp = new Date().toISOString();
  try {
    db.exec(`CREATE TABLE requests (
      id TEXT PRIMARY KEY,type TEXT NOT NULL,accountPlan TEXT NOT NULL DEFAULT '',productUrl TEXT NOT NULL,productDetails TEXT NOT NULL DEFAULT '',voucher TEXT NOT NULL,warranty INTEGER NOT NULL DEFAULT 0,
      quantity INTEGER NOT NULL,name TEXT NOT NULL,phone TEXT NOT NULL,email TEXT NOT NULL,address TEXT NOT NULL DEFAULT '',note TEXT NOT NULL,status TEXT NOT NULL,internalNote TEXT NOT NULL,
      feeAmount INTEGER NOT NULL DEFAULT 0,paymentStatus TEXT NOT NULL DEFAULT 'not_required',privacyConsentVersion TEXT NOT NULL DEFAULT '',privacyConsentedAt TEXT NOT NULL DEFAULT '',userId TEXT,createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL
    ) STRICT;
    CREATE TABLE voucher_inventory (voucher TEXT PRIMARY KEY,tracked INTEGER NOT NULL DEFAULT 0,stockCount INTEGER NOT NULL DEFAULT 0,reservedCount INTEGER NOT NULL DEFAULT 0,updatedAt TEXT NOT NULL) STRICT;
    CREATE TABLE request_reservations (requestId TEXT PRIMARY KEY REFERENCES requests(id),kind TEXT NOT NULL,resource TEXT NOT NULL,quantity INTEGER NOT NULL CHECK(quantity>0),state TEXT NOT NULL CHECK(state IN ('reserved','released','consumed')),expiresAt TEXT NOT NULL) STRICT;`);
    const insert = db.prepare('INSERT INTO requests (id,type,productUrl,voucher,quantity,name,phone,email,address,note,status,internalNote,feeAmount,paymentStatus,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const request = (voucher, current = false) => {
      const id = randomUUID();
      insert.run(id, 'order', 'https://shopee.vn/synthetic-legacy-fixture', voucher, 1, 'Synthetic historical fixture', '0900000000', '', 'Local fixture only', '', 'new', '', 20000, 'pending', current ? timestamp : '2000-01-01T00:00:00.000Z', timestamp);
      return id;
    };
    const api = { voucher: '80', candidateIds: Array.from({ length: 3 }, () => request('80')), knownRequestId: request('80', true), heldCount: 2 };
    db.prepare('INSERT INTO voucher_inventory VALUES (?,1,6,3,?)').run(api.voucher, timestamp);
    db.prepare("INSERT INTO request_reservations VALUES (?,'voucher',?,1,'reserved',?)").run(api.knownRequestId, api.voucher, new Date(Date.now() + 30 * 60000).toISOString());
    const orphan = { voucher: '60', candidateIds: [request('60')], heldCount: 2 };
    db.prepare('INSERT INTO voucher_inventory VALUES (?,1,4,2,?)').run(orphan.voucher, timestamp);
    const browser = { voucher: '100', candidateIds: Array.from({ length: 3 }, () => request('100')), heldCount: 2 };
    db.prepare('INSERT INTO voucher_inventory VALUES (?,1,6,2,?)').run(browser.voucher, timestamp);
    db.exec(`CREATE TABLE account_inventory (id TEXT PRIMARY KEY,plan TEXT NOT NULL,encrypted TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'available',requestId TEXT REFERENCES requests(id),createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL) STRICT`);
    const credentialQuarantine = { sourceIds: ['synthetic-legacy-duplicate-a', 'synthetic-legacy-duplicate-b'], plans: ['synthetic_historical_plan_a', 'synthetic_historical_plan_b'], reason: 'duplicate_identity' };
    // Unknown historical plan IDs keep normal real-plan stock/manual fixtures
    // unchanged while exercising the actual global migration and Admin warning.
    const secret = [{ email: 'synthetic-historical-duplicate@example.test', password: 'SYNTHETIC-HISTORICAL-DUPLICATE-ONLY' }];
    for (let index = 0; index < credentialQuarantine.sourceIds.length; index++) {
      const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(sessionSecret).digest(), iv);
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(secret), 'utf8'), cipher.final()]);
      const encrypted = [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
      db.prepare("INSERT INTO account_inventory VALUES (?,?,?,'available',NULL,?,?)").run(credentialQuarantine.sourceIds[index], credentialQuarantine.plans[index], encrypted, timestamp, timestamp);
    }
    return { api, orphan, browser, credentialQuarantine };
  } finally { db.close(); }
}

/**
 * Materialize historical ambiguity in an owned PostgreSQL QA schema. This tests
 * the real reconciliation/fulfillment guards, not an absent SQLite import tool.
 * PostgreSQL constraints remain enabled; raw duplicate source IDs become UUIDs.
 */
export async function seedPostgresLegacyFixtures(pool, { sessionSecret }) {
  assert.ok(typeof sessionSecret === 'string' && sessionSecret.length >= 32);
  const previousSecret = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = sessionSecret;
  try {
    return await withPostgresTransaction(pool, async client => {
      const context = (await client.query('SELECT current_database() AS database,current_schema() AS schema,inet_server_addr()::text AS host')).rows[0];
      assert.ok(/(^|_)(test|fixture)(_|$)/i.test(context.database),'Fixture database must be explicitly named test/fixture.');
      assert.match(context.schema,/^thienstore_(qa|test)_[a-f0-9]{32}$/,'Fixture schema must be an owned isolated QA schema.');
      assert.ok(['127.0.0.1','::1'].includes(String(context.host).split('/')[0]),'Fixtures require loopback PostgreSQL.');
      assert.equal(Number((await client.query('SELECT COUNT(*) AS total FROM requests')).rows[0].total),0,'Historical fixtures require a fresh schema.');
      const timestamp = new Date();
      async function request(voucher, current = false) {
        const id = randomUUID();
        await client.query("INSERT INTO requests(id,type,product_url,voucher,quantity,name,phone,email,address,note,status,internal_note,fee_amount,payment_status,created_at,updated_at) VALUES($1,'order','https://shopee.vn/synthetic-legacy-fixture',$2,1,'Synthetic historical fixture','0900000000','','Local fixture only','','new','',20000,'pending',$3,$4)",[id,voucher,current ? timestamp : new Date('2000-01-01T00:00:00.000Z'),timestamp]);
        return id;
      }
      const api = { voucher:'80',candidateIds:[],knownRequestId:'',heldCount:2 };
      for (let index=0;index<3;index++) api.candidateIds.push(await request(api.voucher));
      api.knownRequestId = await request(api.voucher,true);
      const orphan = { voucher:'60',candidateIds:[await request('60')],heldCount:2 };
      const browser = { voucher:'100',candidateIds:[],heldCount:2 };
      for (let index=0;index<3;index++) browser.candidateIds.push(await request(browser.voucher));
      for (const fixture of [api,orphan,browser]) {
        const stock = fixture === orphan ? 4 : 6;
        const reserved = fixture === api ? 3 : 2;
        await client.query('UPDATE voucher_inventory SET tracked=true,stock_count=$1,reserved_count=$2,updated_at=$3 WHERE voucher=$4',[stock,reserved,timestamp,fixture.voucher]);
        await client.query('INSERT INTO legacy_voucher_quarantines(voucher,held_count,created_at) VALUES($1,$2,$3)',[fixture.voucher,fixture.heldCount,timestamp]);
        for (const id of fixture.candidateIds) await client.query('INSERT INTO legacy_voucher_candidates(request_id,voucher) VALUES($1,$2)',[id,fixture.voucher]);
      }
      await client.query("INSERT INTO request_reservations(request_id,kind,resource,quantity,state,expires_at) VALUES($1,'voucher',$2,1,'reserved',$3)",[api.knownRequestId,api.voucher,new Date(Date.now()+30*60_000)]);
      const credentialQuarantine = { sourceIds:[randomUUID(),randomUUID()],plans:['synthetic_historical_plan_a','synthetic_historical_plan_b'],reason:'duplicate_identity' };
      const accounts = [{email:'synthetic-historical-duplicate@example.test',password:'SYNTHETIC-HISTORICAL-DUPLICATE-ONLY'}];
      const digest = inventoryAccountDigest(accounts[0]);
      // A single quarantined identity tombstone blocks both ambiguous sources.
      await client.query('INSERT INTO legacy_credential_registry(digest,inventory_id,request_id,quarantined,created_at) VALUES($1,NULL,NULL,true,$2)',[digest,timestamp]);
      for (let index=0;index<credentialQuarantine.sourceIds.length;index++) {
        const id = credentialQuarantine.sourceIds[index];
        await client.query("INSERT INTO account_inventory(id,plan,encrypted,status,request_id,payload_digest,created_at,updated_at) VALUES($1,$2,$3,'available',NULL,$4,$5,$5)",[id,credentialQuarantine.plans[index],encryptAccounts(accounts),digest,timestamp]);
        await client.query("INSERT INTO legacy_credential_quarantines(digest,source_kind,source_id,request_id,reason,created_at) VALUES($1,'inventory',$2,NULL,$3,$4)",[digest,id,credentialQuarantine.reason,timestamp]);
      }
      return { api,orphan,browser,credentialQuarantine };
    });
  } finally {
    if (previousSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSecret;
  }
}
