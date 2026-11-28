import assert from 'node:assert/strict';
import { createCipheriv, createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import inspector from 'node:inspector';
import { cpus } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { hashCustomerPassword } from '../../lib/auth/customer-auth.ts';
import { commerceTermsVersion } from '../../lib/commerce/policies.ts';
import { privacyNoticeVersion } from '../../lib/privacy/privacy.ts';
import { createPostgresAuthStore } from '../../lib/storage/postgres-auth.ts';
import { createPostgresCommerceStore } from '../../lib/storage/postgres-commerce.ts';
import { createPostgresPool, migratePostgres, postgresIdentifier } from '../../lib/storage/postgres.ts';

// Use only TEST_POSTGRES_URL: this workload must never use a runtime database.
// Run: node --env-file=.qa-private/postgres-test.env scripts/qa/profile-commerce.mjs
const label = process.argv.find(value => value.startsWith('--label='))?.slice(8) || 'baseline';
if (!/^[a-z][a-z0-9-]{0,40}$/.test(label) || process.argv.slice(2).some(value => !value.startsWith('--label='))) throw new Error('Use only a bounded --label=name.');
if (process.env.NODE_ENV === 'production' || process.env.APP_ENV === 'production') throw new Error('Profiling is restricted to an isolated local test database.');
const target = process.env.TEST_POSTGRES_URL;
let url;
try { url = new URL(target); } catch { throw new Error('TEST_POSTGRES_URL is required for an isolated fixture.'); }
if (!['postgres:','postgresql:'].includes(url.protocol) || !['localhost','127.0.0.1','::1'].includes(url.hostname.replace(/^\[|\]$/g,'')) || !/(^|_|\/)(test|fixture)(_|$)/i.test(url.pathname)) throw new Error('Profiling requires a loopback database explicitly named test/fixture.');
const schema = 'thienstore_profile_' + randomUUID().replaceAll('-','');
const rawPool = createPostgresPool({ DATABASE_URL: target,NODE_ENV: 'test',POSTGRES_SCHEMA: schema,POSTGRES_POOL_MAX: '4' });
const output = fileURLToPath(new URL('../../docs/qa/thienstore-ui/performance-20261119/',import.meta.url));
const fixtureSecret = 'synthetic-performance-only-' + randomBytes(32).toString('hex');
process.env.SESSION_SECRET = fixtureSecret;
const configuration = { catalogProducts: 100,seedUnitsPerProduct: 25,orders: 40,batchSizes: [1,10,100,500],importRepeats: 5,readRepeats: 20 };
let current = null;
const records = [];
const post = (session,method,params = {}) => new Promise((resolve,reject) => session.post(method,params,(error,result) => error ? reject(error) : resolve(result)));
const rounded = number => Number(number.toFixed(3));
function safeSql(sql) { return (typeof sql === 'string' ? sql : sql?.text || '').replace(/\s+/g,' ').slice(0,180); }
async function queryOn(connection,args) {
  const record = current;
  if (!record) return connection.query(...args);
  const started = performance.now();
  try { return await connection.query(...args); }
  finally {
    const elapsed = performance.now() - started;
    record.queryCount += 1; record.queryAwaitMs += elapsed;
    const key = safeSql(args[0]);
    const entry = record.sql.get(key) || { count: 0,awaitMs: 0 };
    entry.count += 1; entry.awaitMs += elapsed; record.sql.set(key,entry);
  }
}
// A facade keeps pg's original callback internals untouched. Application calls
// use promises, so each awaited query is counted exactly once.
const pool = new Proxy(rawPool,{ get(connection,key) {
  if (key === 'query') return (...args) => queryOn(connection,args);
  if (key === 'connect') return async () => {
    const client = await connection.connect();
    return new Proxy(client,{ get(clientConnection,clientKey) {
      if (clientKey === 'query') return (...args) => queryOn(clientConnection,args);
      const value = Reflect.get(clientConnection,clientKey); return typeof value === 'function' ? value.bind(clientConnection) : value;
    } });
  };
  const value = Reflect.get(connection,key); return typeof value === 'function' ? value.bind(connection) : value;
} });
async function measure(name,units,action) {
  assert.equal(current,null,'Measurements must be sequential.');
  const record = { name,units,queryCount: 0,queryAwaitMs: 0,sql: new Map() };
  const cpu = process.cpuUsage(); const wall = performance.now(); current = record;
  try { return await action(); }
  finally {
    current = null;
    const used = process.cpuUsage(cpu);
    records.push({ ...record,wallMs: performance.now() - wall,cpuUserMs: used.user / 1000,cpuSystemMs: used.system / 1000 });
  }
}
function aggregate() {
  const groups = new Map();
  for (const row of records) { const rows = groups.get(row.name) || []; rows.push(row); groups.set(row.name,rows); }
  return [...groups].map(([name,rows]) => {
    const times = rows.map(row => row.wallMs).sort((a,b) => a-b);
    const average = key => rounded(rows.reduce((sum,row) => sum + row[key],0) / rows.length);
    const sql = new Map();
    for (const row of rows) for (const [text,value] of row.sql) { const previous = sql.get(text) || { count: 0,awaitMs: 0 }; previous.count += value.count; previous.awaitMs += value.awaitMs; sql.set(text,previous); }
    return { name,repeats: rows.length,unitsPerRun: rows[0].units,medianMs: rounded(times[Math.floor(times.length/2)]),p95Ms: rounded(times[Math.ceil(times.length*.95)-1]),averageMs: average('wallMs'),averageCpuUserMs: average('cpuUserMs'),averageCpuSystemMs: average('cpuSystemMs'),averageQueryCount: average('queryCount'),averageQueryAwaitMs: average('queryAwaitMs'),topSql: [...sql].sort((a,b) => b[1].awaitMs-a[1].awaitMs).slice(0,8).map(([text,value]) => ({ sql:text,count:value.count,awaitMs:rounded(value.awaitMs) })) };
  });
}
function summarizeCpu(profile) {
  const nodes = new Map(profile.nodes.map(node => [node.id,node])); const groups = new Map(); const functions = new Map();
  const category = frame => frame.functionName === '(idle)' ? 'idle / async wait' : /node:internal\/crypto|node:crypto/.test(frame.url) ? 'native crypto bindings and wrappers' : /node_modules[\\/]pg/.test(frame.url) ? 'PostgreSQL driver JS' : /lib[\\/]storage[\\/]postgres-commerce/.test(frame.url) ? 'commerce TypeScript' : /scripts[\\/]qa[\\/]profile-commerce/.test(frame.url) ? 'profiling workload and instrumentation' : frame.functionName === '(garbage collector)' ? 'garbage collection' : 'Node/runtime/other';
  for (let index = 0; index < (profile.samples?.length || 0); index++) {
    const frame = nodes.get(profile.samples[index])?.callFrame; if (!frame) continue;
    const milliseconds = (profile.timeDeltas?.[index] || 0) / 1000;
    const group = category(frame); groups.set(group,(groups.get(group) || 0)+milliseconds);
    const key = (frame.functionName || '(anonymous)') + ' @ ' + frame.url.replaceAll('\\','/').split('/').slice(-3).join('/') + ':' + (frame.lineNumber+1);
    functions.set(key,(functions.get(key) || 0)+milliseconds);
  }
  return { method:'V8 sampled self-time, including idle; native bindings are not exclusive OpenSSL CPU measurements.',categories:[...groups].map(([category,selfMs]) => ({category,selfMs:rounded(selfMs)})).sort((a,b) => b.selfMs-a.selfMs),topFunctions:[...functions].sort((a,b) => b[1]-a[1]).slice(0,20).map(([name,selfMs]) => ({name,selfMs:rounded(selfMs)})) };
}
function payload(prefix,index) { return 'synthetic-' + prefix + '-' + index + '@example.test|Synthetic-only-pass-' + index + '|fixture-note-no-real-account'; }
function cryptoPrimitives(values,rounds) {
  // Same SHA-256 key derivation + HMAC + AES-256-GCM primitives as addInventory;
  // this synthetic microbenchmark does not replace the repository implementation.
  for (let round = 0; round < rounds; round++) for (const value of values) {
    const key = createHash('sha256').update('commerce-payload-v1:' + fixtureSecret).digest();
    const hash = createHmac('sha256',key).update(value).digest('hex');
    const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm',createHash('sha256').update('commerce-payload-v1:' + fixtureSecret).digest(),iv);
    const ciphertext = Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
    const authenticationTag = cipher.getAuthTag();
    const encrypted = [iv,authenticationTag,ciphertext].map(part => part.toString('base64url')).join('.');
    assert.equal(hash.length,64); assert.equal(authenticationTag.length,16); assert.ok(encrypted.length>0);
  }
}
let session; let report; let failure;
try {
  const migration = await migratePostgres(rawPool,{ schema });
  const store = createPostgresCommerceStore(pool,{ salesConfiguration: () => ({paymentSandbox:'true'}) });
  const auth = createPostgresAuthStore(rawPool);
  const customer = await auth.createCustomer('Synthetic profile customer','0900000099',hashCustomerPassword('Synthetic-Profile!123'));
  const products = [];
  for (let index = 0; index < configuration.catalogProducts; index++) {
    const product = await store.saveProduct({slug:'synthetic-profile-'+index,name:'Synthetic profile product '+index,description:'Isolated QA fixture; no distribution or sale claim.',kind:'digital',fulfillment:'instant',price:25_000,durationDays:0,warrantyDays:7,active:true});
    products.push(product); await store.addInventory(product.id,Array.from({length:configuration.seedUnitsPerProduct},(_,unit) => payload('seed-'+index,unit)));
  }
  const consent = JSON.stringify({privacy:privacyNoticeVersion,terms:commerceTermsVersion});
  for (let index = 0; index < configuration.orders; index++) {
    await store.setCartItem(customer.id,products[index%products.length].id,1);
    const order = await store.checkout(customer.id,'synthetic-profile-order-'+index,consent);
    assert.equal(await store.confirmPayment('synthetic-profile-payment-'+index,order.id,order.totalAmount,'{"synthetic":true}'),'confirmed');
  }
  await rawPool.query('ANALYZE');
  await store.listProducts(true); await store.dashboard();
  session = new inspector.Session(); session.connect(); await post(session,'Profiler.enable'); await post(session,'Profiler.setSamplingInterval',{interval:1000}); await post(session,'Profiler.start');
  const values = Array.from({length:500},(_,index) => payload('micro',index));
  for (let repeat = 0; repeat < 5; repeat++) {
    await measure('typescript.validate-dedupe-500x200',100_000,() => {
      for (let round = 0; round < 200; round++) { const normalized = values.map(value => value.trim()); assert.equal(new Set(normalized).size,500); }
    });
    await measure('native-crypto-equivalent.500x8',4000,() => cryptoPrimitives(values,8));
  }
  for (const size of configuration.batchSizes) for (let repeat = 0; repeat < configuration.importRepeats; repeat++) {
    const inputs = Array.from({length:size},(_,index) => payload('batch-'+size+'-'+repeat,index));
    await measure('inventory.import.'+size,size,() => store.addInventory(products[0].id,inputs));
  }
  const beforeDuplicate = Number((await rawPool.query('SELECT COUNT(*) AS total FROM commerce_inventory')).rows[0].total);
  for (let repeat = 0; repeat < 3; repeat++) {
    for (const position of ['first','last']) {
      const duplicate = payload('seed-0',0); const input = Array.from({length:499},(_,index) => payload('rejected-'+position+'-'+repeat,index));
      input[position === 'first' ? 'unshift' : 'push'](duplicate);
      await measure('inventory.duplicate-existing-'+position,500,async () => { await assert.rejects(store.addInventory(products[0].id,input),error => error?.status===409); });
    }
    await measure('inventory.duplicate-within-batch',500,async () => { await assert.rejects(store.addInventory(products[0].id,[...values.slice(0,499),values[0]]),error => error?.status===409); });
  }
  assert.equal(Number((await rawPool.query('SELECT COUNT(*) AS total FROM commerce_inventory')).rows[0].total),beforeDuplicate,'Rejected batches must roll back all newly inserted rows.');
  for (let repeat = 0; repeat < configuration.readRepeats; repeat++) {
    await measure('catalog.listProducts',configuration.catalogProducts,async () => assert.equal((await store.listProducts(true)).length,configuration.catalogProducts));
    await measure('admin.dashboard',configuration.orders,async () => { const dashboard = await store.dashboard(); assert.equal(dashboard.orders,configuration.orders); assert.equal(dashboard.fulfilledOrders,configuration.orders); });
  }
  const profile = (await post(session,'Profiler.stop')).profile;
  const counts = (await rawPool.query("SELECT count(*) AS units,count(*) FILTER(WHERE status='sold') AS sold FROM commerce_inventory")).rows[0];
  report = { generatedAt:new Date().toISOString(),label,environment:{node:process.version,platform:process.platform,architecture:process.arch,logicalCpus:cpus().length,postgresVersion:Number((await rawPool.query("SELECT current_setting('server_version_num') AS version")).rows[0].version),isolation:'Random dedicated schema in loopback TEST_POSTGRES_URL; no runtime database URL used.'},configuration,migrationVersion:migration.currentVersion,fixture:{products:products.length,orders:configuration.orders,inventoryUnits:Number(counts.units),soldUnits:Number(counts.sold),rejectedBatchRollbackVerified:true},measurements:aggregate(),cpuProfile:summarizeCpu(profile),limitations:['Query await includes pool/network/driver/server time; it is not PostgreSQL server CPU.','Process CPU and query await overlap and must not be added or subtracted as exclusive categories.','The native crypto microbenchmark includes JS wrappers and assertions around the same primitives.','Synthetic local warm-cache evidence is not production capacity, load, latency, or external payment validation.'],cleanup:{schemaDropped:false,poolClosed:false}};
  await mkdir(output,{recursive:true});
  await writeFile(join(output,label+'.cpuprofile'),JSON.stringify(profile));
} catch (error) {
  failure = error;
} finally {
  if (session) { try { session.disconnect(); } catch {} }
  try { assert.match(schema,/^thienstore_profile_[a-f0-9]{32}$/); await rawPool.query('DROP SCHEMA IF EXISTS '+postgresIdentifier(schema)+' CASCADE'); if (report) report.cleanup.schemaDropped=true; }
  catch (error) { failure ||= error; }
  try { await rawPool.end(); if(report) report.cleanup.poolClosed=true; } catch(error) { failure ||= error; }
}
if (report) { await writeFile(join(output,label+'.json'),JSON.stringify(report,null,2)+'\n'); console.log(JSON.stringify({label,evidence:'docs/qa/thienstore-ui/performance-20261119/'+label+'.json',fixture:report.fixture,cleanup:report.cleanup,measurements:report.measurements.map(({name,medianMs,averageQueryCount,averageQueryAwaitMs,averageCpuUserMs,averageCpuSystemMs}) => ({name,medianMs,averageQueryCount,averageQueryAwaitMs,averageCpuUserMs,averageCpuSystemMs}))},null,2)); }
if (failure) { console.error('Synthetic profile failed; no connection string or payload is logged. Error class: '+(failure?.name || 'Error')+'. Code: '+(/^[A-Z0-9_]{1,12}$/.test(failure?.code || '') ? failure.code : 'redacted')+'.'); process.exitCode=1; }
