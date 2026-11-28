import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test, { type TestContext } from 'node:test';
import { createLegacySupportStore, LegacySupportError } from '../../lib/orders/support.ts';
import type { RequestRecord } from '../../lib/orders/requests.ts';

function schema(db: DatabaseSync) {
  db.exec("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; CREATE TABLE users(id TEXT PRIMARY KEY) STRICT; INSERT INTO users VALUES ('owner'),('other');" +
    'CREATE TABLE requests(id TEXT PRIMARY KEY,type TEXT NOT NULL,accountPlan TEXT NOT NULL,productUrl TEXT NOT NULL,productDetails TEXT NOT NULL,voucher TEXT NOT NULL,warranty INTEGER NOT NULL,quantity INTEGER NOT NULL,name TEXT NOT NULL,phone TEXT NOT NULL,email TEXT NOT NULL,address TEXT NOT NULL,note TEXT NOT NULL,status TEXT NOT NULL,internalNote TEXT NOT NULL,feeAmount INTEGER NOT NULL,paymentStatus TEXT NOT NULL,privacyConsentVersion TEXT NOT NULL,privacyConsentedAt TEXT NOT NULL,salesReviewFingerprint TEXT NOT NULL,userId TEXT REFERENCES users(id),createdAt TEXT NOT NULL,updatedAt TEXT NOT NULL) STRICT;' +
    'CREATE TABLE request_shipments(requestId TEXT PRIMARY KEY REFERENCES requests(id),status TEXT NOT NULL) STRICT;' +
    'CREATE TABLE commerce_refunds(id TEXT PRIMARY KEY,reference TEXT NOT NULL UNIQUE) STRICT;' +
    'CREATE TABLE fixture_holds(requestId TEXT PRIMARY KEY REFERENCES requests(id),released INTEGER NOT NULL) STRICT;');
}
function fixture(t: TestContext, hook: (request: RequestRecord, db: DatabaseSync) => void = () => {}) {
  const db = new DatabaseSync(':memory:'); schema(db); t.after(() => db.close());
  const support = createLegacySupportStore(db, { onFullUndeliveredRefund: request => hook(request, db) });
  return { db, support, request: (overrides: Partial<RequestRecord> = {}) => insertRequest(db, overrides) };
}
function insertRequest(db: DatabaseSync, overrides: Partial<RequestRecord> = {}) {
  const row: RequestRecord = { id:randomUUID(),type:'order',accountPlan:'',productUrl:'https://shopee.vn/synthetic',productDetails:'',voucher:'100',warranty:true,quantity:1,name:'Synthetic support owner',phone:'0900000000',email:'owner@example.test',address:'Synthetic only',note:'',status:'completed',internalNote:'',feeAmount:25_000,paymentStatus:'confirmed',privacyConsentVersion:'synthetic',privacyConsentedAt:'2000-01-01T00:00:00.000Z',salesReviewFingerprint:'synthetic',userId:'owner',createdAt:'2000-01-01T00:00:00.000Z',updatedAt:'2000-01-01T00:00:00.000Z',...overrides };
  const values = { ...row,warranty:row.warranty ? 1 : 0 }; const keys=Object.keys(values);
  db.prepare('INSERT INTO requests ('+keys.join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')').run(...Object.values(values));
  db.prepare('INSERT INTO fixture_holds VALUES (?,0)').run(row.id); return row;
}
const refund = { kind:'refund' as const,reason:'Synthetic refund review request' };
const warranty = { kind:'warranty' as const,reason:'Synthetic warranty review request' };
function status(code:number) { return (error:unknown)=>error instanceof LegacySupportError && error.status===code; }
function count(db:DatabaseSync,table:string) { return Number(db.prepare('SELECT count(*) AS n FROM '+table).get()!.n); }

test('legacy support requires the authenticated owner and a confirmed positive fee for refunds',t=>{
  const {support,request}=fixture(t);const paid=request();
  assert.throws(()=>support.createClaim('other',paid.id,refund),status(404));
  assert.throws(()=>support.createClaim('owner',randomUUID(),refund),status(404));
  assert.throws(()=>support.createClaim('owner',request({paymentStatus:'pending'}).id,refund),status(409));
  assert.throws(()=>support.createClaim('owner',request({feeAmount:0,paymentStatus:'not_required'}).id,refund),status(409));
  const claim=support.createClaim('owner',paid.id,refund);assert.equal(claim.userId,'owner');assert.equal(claim.status,'open');assert.equal(claim.version,1);
  assert.deepEqual(support.listClaims(paid.id,'other'),[]);assert.equal(support.listClaims(undefined,'owner').length,1);
});

test('legacy support bounds reasons, decision notes, amounts, references and versions before writes',t=>{
  const {db,support,request}=fixture(t);const paid=request();
  for(const reason of ['', 'short', 'x'.repeat(2001)])assert.throws(()=>support.createClaim('owner',paid.id,{...refund,reason}),status(400));
  assert.throws(()=>support.createClaim('owner',paid.id,{...refund,kind:'other'} as never),status(400));assert.equal(count(db,'legacy_support_claims'),0);
  const claim=support.createClaim('owner',paid.id,refund);
  for(const amount of [0,-1,1.5,Number.NaN,Number.MAX_SAFE_INTEGER])assert.throws(()=>support.resolveClaim(claim.id,{action:'approve_refund',note:'',amount,expectedVersion:1}),status(400));
  assert.throws(()=>support.resolveClaim(claim.id,{action:'approve_refund',note:'x'.repeat(2001),amount:100,expectedVersion:1}),status(400));
  assert.throws(()=>support.resolveClaim(claim.id,{action:'approve_refund',note:'',amount:100,expectedVersion:0}),status(400));
  support.resolveClaim(claim.id,{action:'approve_refund',note:'',amount:100,expectedVersion:1});
  for(const reference of ['', ' ', 'x'.repeat(129)])assert.throws(()=>support.recordRefund(claim.id,{reference,amount:100,expectedVersion:2}),status(400));assert.equal(count(db,'legacy_support_refunds'),0);
});

test('legacy warranty needs a paid completed physical order with purchased warranty and invents no expiry window',t=>{
  const {support,request}=fixture(t);
  for(const overrides of [{type:'account' as const},{warranty:false},{status:'processing' as const},{paymentStatus:'pending' as const}])assert.throws(()=>support.createClaim('owner',request(overrides).id,warranty),status(409));
  const claim=support.createClaim('owner',request().id,warranty);const result=support.resolveClaim(claim.id,{action:'resolve',note:'Manual review completed without automatic replacement.',expectedVersion:1});assert.equal(result.status,'resolved');assert.equal(result.version,2);
});

test('legacy requests permit one active case and terminal decisions reject stale or repeated mutations',t=>{
  const {support,request}=fixture(t);const paid=request();const first=support.createClaim('owner',paid.id,warranty);assert.equal(support.hasActiveClaims(paid.id),true);
  assert.throws(()=>support.createClaim('owner',paid.id,refund),status(409));assert.throws(()=>support.resolveClaim(first.id,{action:'reject',note:'',expectedVersion:2}),status(409));
  support.resolveClaim(first.id,{action:'reject',note:'Reviewed and rejected.',expectedVersion:1});assert.equal(support.hasActiveClaims(paid.id),false);
  assert.throws(()=>support.resolveClaim(first.id,{action:'resolve',note:'',expectedVersion:2}),status(409));
  const next=support.createClaim('owner',paid.id,refund);assert.throws(()=>support.resolveClaim(next.id,{action:'resolve',note:'',expectedVersion:1}),status(409));assert.equal(support.listClaims(paid.id).length,2);
});

test('undelivered legacy approval requires the full fee and never transfers money or releases a hold',t=>{
  let calls=0;const {db,support,request}=fixture(t,()=>{calls++;});const paid=request({status:'processing'});const claim=support.createClaim('owner',paid.id,refund);
  assert.throws(()=>support.resolveClaim(claim.id,{action:'approve_refund',note:'',amount:10_000,expectedVersion:1}),status(409));
  const approved=support.resolveClaim(claim.id,{action:'approve_refund',note:'Full manual refund approved.',amount:25_000,expectedVersion:1});assert.equal(approved.status,'refund_approved');assert.equal(approved.version,2);
  assert.equal(support.hasFulfillmentHold(paid.id),true);assert.equal(support.hasRecordedRefund(paid.id),false);assert.equal(calls,0);assert.equal(db.prepare('SELECT status FROM requests WHERE id=?').get(paid.id)!.status,'processing');assert.equal(count(db,'legacy_support_refunds'),0);
  assert.throws(()=>support.resolveClaim(claim.id,{action:'reject',note:'',expectedVersion:2}),status(409));
});

test('completed legacy partial refunds stay cumulatively bounded and full refunds block any new support case',t=>{
  const {db,support,request}=fixture(t);const paid=request();const first=support.createClaim('owner',paid.id,refund);
  support.resolveClaim(first.id,{action:'approve_refund',note:'Partial review.',amount:10_000,expectedVersion:1});support.recordRefund(first.id,{reference:'synthetic-partial-1',amount:10_000,expectedVersion:2});
  const second=support.createClaim('owner',paid.id,refund);assert.throws(()=>support.resolveClaim(second.id,{action:'approve_refund',note:'',amount:15_001,expectedVersion:1}),status(409));
  support.resolveClaim(second.id,{action:'approve_refund',note:'Remaining fee.',amount:15_000,expectedVersion:1});assert.throws(()=>support.recordRefund(second.id,{reference:'synthetic-excess',amount:15_001,expectedVersion:2}),status(409));
  support.recordRefund(second.id,{reference:'synthetic-partial-2',amount:15_000,expectedVersion:2});assert.equal(Number(db.prepare('SELECT sum(amount) AS total FROM legacy_support_refunds').get()!.total),25_000);
  for(const input of [refund,warranty])assert.throws(()=>support.createClaim('owner',paid.id,input),status(409));assert.equal(db.prepare('SELECT status FROM requests WHERE id=?').get(paid.id)!.status,'completed');
});

test('legacy refund recording is exactly idempotent before stale-version rejection and conflicts never write',t=>{
  const {db,support,request}=fixture(t);const paid=request();const claim=support.createClaim('owner',paid.id,refund);support.resolveClaim(claim.id,{action:'approve_refund',note:'',amount:25_000,expectedVersion:1});
  const first=support.recordRefund(claim.id,{reference:'synthetic-exact-reference',amount:10_000,expectedVersion:2});assert.equal(first.version,3);assert.equal(first.status,'refund_approved');assert.equal(support.hasRecordedRefund(paid.id),true);
  assert.deepEqual(support.recordRefund(claim.id,{reference:'synthetic-exact-reference',amount:10_000,expectedVersion:2}),first);
  assert.throws(()=>support.recordRefund(claim.id,{reference:'synthetic-exact-reference',amount:9999,expectedVersion:3}),status(409));assert.throws(()=>support.recordRefund(claim.id,{reference:'synthetic-next-reference',amount:15_000,expectedVersion:2}),status(409));assert.equal(count(db,'legacy_support_refunds'),1);assert.equal(support.hasFulfillmentHold(paid.id),true);
});

test('legacy refund references conflict across cases and against the commerce refund ledger',t=>{
  const {db,support,request}=fixture(t);const a=request(),b=request();const first=support.createClaim('owner',a.id,refund),second=support.createClaim('owner',b.id,refund);
  for(const claim of [first,second])support.resolveClaim(claim.id,{action:'approve_refund',note:'',amount:25_000,expectedVersion:1});
  support.recordRefund(first.id,{reference:'shared-synthetic-reference',amount:25_000,expectedVersion:2});assert.throws(()=>support.recordRefund(second.id,{reference:'shared-synthetic-reference',amount:25_000,expectedVersion:2}),status(409));
  db.prepare('INSERT INTO commerce_refunds VALUES (?,?)').run('commerce-fixture','commerce-synthetic-reference');assert.throws(()=>support.recordRefund(second.id,{reference:'commerce-synthetic-reference',amount:25_000,expectedVersion:2}),status(409));assert.equal(count(db,'legacy_support_refunds'),1);assert.equal(support.listClaims(b.id)[0].version,2);
});

test('full undelivered refund invokes the release hook exactly once inside the ledger transaction',t=>{
  let calls=0;const {db,support,request}=fixture(t,(row,connection)=>{calls++;connection.prepare("UPDATE requests SET status='cancelled' WHERE id=?").run(row.id);connection.prepare('UPDATE fixture_holds SET released=1 WHERE requestId=?').run(row.id);});const paid=request({status:'processing'});const claim=support.createClaim('owner',paid.id,refund);
  support.resolveClaim(claim.id,{action:'approve_refund',note:'',amount:25_000,expectedVersion:1});support.recordRefund(claim.id,{reference:'synthetic-refund-part1',amount:10_000,expectedVersion:2});assert.equal(calls,0);assert.equal(db.prepare('SELECT released FROM fixture_holds WHERE requestId=?').get(paid.id)!.released,0);
  const full=support.recordRefund(claim.id,{reference:'synthetic-refund-part2',amount:15_000,expectedVersion:3});assert.equal(full.status,'refunded');assert.equal(full.version,4);assert.equal(calls,1);assert.equal(db.prepare('SELECT status FROM requests WHERE id=?').get(paid.id)!.status,'cancelled');assert.equal(db.prepare('SELECT released FROM fixture_holds WHERE requestId=?').get(paid.id)!.released,1);
  support.recordRefund(claim.id,{reference:'synthetic-refund-part2',amount:15_000,expectedVersion:3});assert.equal(calls,1);
});

test('release-hook failure rolls back refund, claim version, audit and every hook mutation',t=>{
  const {db,support,request}=fixture(t,(row,connection)=>{connection.prepare("UPDATE requests SET status='cancelled' WHERE id=?").run(row.id);connection.prepare('UPDATE fixture_holds SET released=1 WHERE requestId=?').run(row.id);throw new Error('Synthetic hook rollback');});const paid=request({status:'processing'});const claim=support.createClaim('owner',paid.id,refund);support.resolveClaim(claim.id,{action:'approve_refund',note:'',amount:25_000,expectedVersion:1});const audits=count(db,'legacy_support_audit');
  assert.throws(()=>support.recordRefund(claim.id,{reference:'synthetic-rollback',amount:25_000,expectedVersion:2}),/Synthetic hook rollback/);assert.equal(count(db,'legacy_support_refunds'),0);assert.equal(count(db,'legacy_support_audit'),audits);assert.equal(support.listClaims(paid.id)[0].version,2);assert.equal(support.listClaims(paid.id)[0].refundedAmount,0);assert.equal(db.prepare('SELECT status FROM requests WHERE id=?').get(paid.id)!.status,'processing');assert.equal(db.prepare('SELECT released FROM fixture_holds WHERE requestId=?').get(paid.id)!.released,0);
});

test('full refunds preserve shipped, delivered, returned and completed physical facts',t=>{
  let calls=0;const {db,support,request}=fixture(t,()=>{calls++;});
  for(const shipment of ['shipped','delivered','returned']){const paid=request({status:'processing'});db.prepare('INSERT INTO request_shipments VALUES (?,?)').run(paid.id,shipment);const claim=support.createClaim('owner',paid.id,refund);support.resolveClaim(claim.id,{action:'approve_refund',note:'',amount:25_000,expectedVersion:1});support.recordRefund(claim.id,{reference:'synthetic-facts-'+shipment,amount:25_000,expectedVersion:2});assert.equal(db.prepare('SELECT status FROM request_shipments WHERE requestId=?').get(paid.id)!.status,shipment);assert.equal(db.prepare('SELECT status FROM requests WHERE id=?').get(paid.id)!.status,'processing');}
  const completed=request();const claim=support.createClaim('owner',completed.id,refund);support.resolveClaim(claim.id,{action:'approve_refund',note:'',amount:25_000,expectedVersion:1});support.recordRefund(claim.id,{reference:'synthetic-completed',amount:25_000,expectedVersion:2});assert.equal(calls,0);
});

test('legacy support schema is idempotent and returns plain JSON with immutable minimal audits',t=>{
  const {db,support,request}=fixture(t);const paid=request();const claim=support.createClaim('owner',paid.id,warranty);createLegacySupportStore(db,{onFullUndeliveredRefund:()=>{}});const rows=support.listClaims();assert.equal(rows.length,1);assert.equal(Object.getPrototypeOf(rows[0]),Object.prototype);assert.deepEqual(JSON.parse(JSON.stringify(rows[0])),rows[0]);
  const audit=db.prepare('SELECT * FROM legacy_support_audit WHERE claimId=?').get(claim.id)!;assert.equal(String(audit.details).includes(warranty.reason),false);assert.equal(String(audit.details).includes('owner@example.test'),false);assert.throws(()=>db.prepare("UPDATE legacy_support_audit SET details='{}'").run(),/immutable/i);assert.throws(()=>db.prepare('DELETE FROM legacy_support_audit').run(),/immutable/i);assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

function raceWorker(path:string,action:'claim'|'refund',requestId:string,claimId=''){
  const source=["import {DatabaseSync} from 'node:sqlite';import {once} from 'node:events';",'import {createLegacySupportStore} from '+JSON.stringify(new URL('../../lib/orders/support.ts',import.meta.url).href)+';',"const db=new DatabaseSync(process.argv[1]);const support=createLegacySupportStore(db,{onFullUndeliveredRefund:()=>{}});console.log('ready');await once(process.stdin,'data');", "try{const result=process.argv[2]==='claim'?support.createClaim('owner',process.argv[3],{kind:'refund',reason:'Synthetic concurrent refund review'}):support.recordRefund(process.argv[4],{reference:'synthetic-worker-'+process.pid,amount:25000,expectedVersion:2});console.log(JSON.stringify({ok:true,id:result.id}));}catch(error){console.log(JSON.stringify({ok:false,status:error.status,message:error.message}));}finally{db.close();}"].join('');
  const child=spawn(process.execPath,['--experimental-strip-types','--input-type=module','-e',source,path,action,requestId,claimId],{stdio:['pipe','pipe','pipe'],windowsHide:true});let output='';let stderr='';let readyResolve!:()=>void;let readyReject!:(error:Error)=>void;let resultResolve!:(value:{ok:boolean;status?:number})=>void;let resultReject!:(error:Error)=>void;
  const ready=new Promise<void>((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});const result=new Promise<{ok:boolean;status?:number}>((resolve,reject)=>{resultResolve=resolve;resultReject=reject;});void result.catch(()=>{});child.stderr.on('data',chunk=>{stderr+=chunk.toString();});child.stdout.on('data',chunk=>{output+=chunk.toString();for(;;){const at=output.indexOf('\n');if(at<0)break;const line=output.slice(0,at).trim();output=output.slice(at+1);if(line==='ready')readyResolve();else if(line.startsWith('{')){try{resultResolve(JSON.parse(line));}catch(error){resultReject(error as Error);}}}});child.on('error',error=>{readyReject(error);resultReject(error);});const exited=new Promise<void>(resolve=>child.on('exit',code=>{const error=new Error('Synthetic support worker exited '+code+': '+stderr);readyReject(error);resultReject(error);resolve();}));return {child,ready,result,exited};
}

test('concurrent legacy workers cannot create two active cases or refund the same fee twice',{timeout:20_000},async t=>{
  const parent=resolve(process.cwd());const directory=mkdtempSync(join(parent,'.legacy-support-race-'));const path=join(directory,'requests.sqlite');const db=new DatabaseSync(path);schema(db);const support=createLegacySupportStore(db,{onFullUndeliveredRefund:()=>{}});const paid=insertRequest(db);const workers:ReturnType<typeof raceWorker>[]=[];
  t.after(async()=>{for(const item of workers)item.child.kill();await Promise.all(workers.map(item=>item.exited));db.close();if(dirname(resolve(directory))!==parent||!basename(directory).startsWith('.legacy-support-race-'))throw new Error('Unsafe support fixture cleanup');rmSync(directory,{recursive:true,force:true});});
  const claimers=[raceWorker(path,'claim',paid.id),raceWorker(path,'claim',paid.id)];workers.push(...claimers);await Promise.all(claimers.map(item=>item.ready));for(const item of claimers)item.child.stdin.end('start\n');const claims=await Promise.all(claimers.map(item=>item.result));assert.equal(claims.filter(item=>item.ok).length,1);assert.equal(claims.find(item=>!item.ok)!.status,409);
  const claim=support.listClaims(paid.id)[0];support.resolveClaim(claim.id,{action:'approve_refund',note:'Concurrent synthetic fee.',amount:25_000,expectedVersion:1});const payers=[raceWorker(path,'refund',paid.id,claim.id),raceWorker(path,'refund',paid.id,claim.id)];workers.push(...payers);await Promise.all(payers.map(item=>item.ready));for(const item of payers)item.child.stdin.end('start\n');const refunds=await Promise.all(payers.map(item=>item.result));assert.equal(refunds.filter(item=>item.ok).length,1);assert.equal(refunds.find(item=>!item.ok)!.status,409);assert.equal(count(db,'legacy_support_refunds'),1);assert.equal(support.listClaims(paid.id)[0].refundedAmount,25_000);assert.equal(support.listClaims(paid.id)[0].version,3);assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});
