import {CommerceError} from '../commerce/types.ts';
export const activityDomains=['orders','commerce','staff','shipping','support','content','promotions','backups','settings','referrals','notifications'] as const;
export type ActivityDomain=typeof activityDomains[number];
export type ActivityEvent={id:string;domain:ActivityDomain;actor:string|null;action:string;targetId:string;createdAt:string};
export type ActivityPage={items:ActivityEvent[];total:number;page:number;pageSize:number;pageCount:number};
export type ActivityFilter={domain:ActivityDomain|'all';q:string;from:string;to:string;page:number;pageSize:number};
export function readActivityFilter(params:URLSearchParams):ActivityFilter{
  const domain=params.get('domain')||'all',q=(params.get('q')||'').trim();
  if(domain!=='all'&&!activityDomains.includes(domain as ActivityDomain))throw new CommerceError('Nhóm nhật ký không hợp lệ.');
  if(q.length>120||[...q].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))throw new CommerceError('Tìm kiếm nhật ký tối đa 120 ký tự.');
  const date=(name:string)=>{const value=params.get(name)||'';if(value&&(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value))throw new CommerceError('Ngày lọc không hợp lệ.');return value;};
  const from=date('from'),to=date('to');if(from&&to&&from>to)throw new CommerceError('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  const number=(name:string,fallback:number,max:number)=>{const raw=params.get(name);if(raw===null||raw==='')return fallback;if(!/^[0-9]{1,7}$/.test(raw)||Number(raw)<1)throw new CommerceError('Phân trang nhật ký không hợp lệ.');return Math.min(Number(raw),max);};
  return {domain:domain as ActivityFilter['domain'],q,from,to,page:number('page',1,1000000),pageSize:number('pageSize',20,50)};
}
