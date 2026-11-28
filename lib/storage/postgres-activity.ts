import type {Pool} from 'pg';
import {readActivityFilter,type ActivityEvent,type ActivityPage} from '../admin/activity.ts';
import {withPostgresTransaction} from './postgres.ts';
import {postgresBounds,postgresIso,postgresNumber} from './postgres-values.ts';

// A fixed metadata-only projection. Never expose audit JSON: it may contain
// private customer messages, internal notes or former fulfillment information.
const sources=[
  "SELECT request_id::text||':'||version::text AS id,'orders'::text AS domain,NULL::text AS actor,'shipment.'||status AS action,request_id::text AS target_id,created_at FROM request_shipment_events",
  "SELECT id::text,'orders',NULL::text,action,request_id::text,created_at FROM legacy_support_audit",
  "SELECT id::text,'commerce',NULLIF(details->>'actor',''),action,target_id,created_at FROM commerce_audit",
  "SELECT id::text,'staff',actor,action,target_id::text,created_at FROM staff_audit",
  "SELECT id::text,'shipping',actor,action,carrier_id::text,created_at FROM shipping_carrier_audit",
  "SELECT id::text,'support',actor,action,ticket_id::text,created_at FROM support_ticket_audit",
  "SELECT id::text,'content',actor,action,document_id::text,created_at FROM content_audit",
  "SELECT id::text,'promotions',actor,action,promotion_id::text,created_at FROM promotion_audit",
  "SELECT id::text,'backups',actor,action,job_id::text,created_at FROM postgres_backup_audit",
  "SELECT id::text,'settings',actor,'settings.updated','storefront',created_at FROM site_settings_audit",
  "SELECT id::text,'referrals',actor,action,target_id,created_at FROM referral_audit",
  "SELECT id::text,'notifications',actor,action,announcement_id::text,created_at FROM notification_audit",
].join(' UNION ALL ');
export function createPostgresActivityStore(pool:Pool){return {
  async listActivity(params:URLSearchParams):Promise<ActivityPage>{
    const input=readActivityFilter(params);
    const values:unknown[]=[input.domain,input.q,input.from||null,input.to||null];
    const where=" WHERE ($1::text='all' OR domain=$1) AND ($2::text='' OR strpos(lower(action),lower($2))>0 OR strpos(lower(target_id),lower($2))>0 OR strpos(lower(coalesce(actor,'')),lower($2))>0) AND ($3::date IS NULL OR created_at >= $3::date::timestamp AT TIME ZONE 'UTC') AND ($4::date IS NULL OR created_at < ($4::date+1)::timestamp AT TIME ZONE 'UTC')";
    return withPostgresTransaction(pool,async client=>{
      const total=postgresNumber((await client.query('SELECT count(*) AS count FROM ('+sources+') activity'+where,values)).rows[0].count);
      const bounds=postgresBounds(total,input.page,input.pageSize,50);
      const rows=(await client.query('SELECT id,domain,actor,action,target_id,created_at FROM ('+sources+') activity'+where+' ORDER BY created_at DESC,domain,id DESC LIMIT $5 OFFSET $6',[...values,bounds.pageSize,bounds.offset])).rows;
      const items:ActivityEvent[]=rows.map(row=>({id:row.domain+':'+row.id,domain:row.domain,actor:row.actor||null,action:String(row.action),targetId:String(row.target_id),createdAt:postgresIso(row.created_at)}));
      return {items,total,page:bounds.page,pageSize:bounds.pageSize,pageCount:Math.ceil(total/bounds.pageSize)};
    },{isolation:'repeatable read',readOnly:true});
  },
};}
export type PostgresActivityStore=ReturnType<typeof createPostgresActivityStore>;
