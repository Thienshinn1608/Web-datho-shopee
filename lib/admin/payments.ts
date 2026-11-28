import {CommerceError} from '../commerce/types.ts';
export type PaymentKind='receipt'|'refund'|'pending';
export type PaymentSource='legacy'|'commerce';
export type PaymentEntry={id:string;kind:PaymentKind;source:PaymentSource;orderId:string;customerName:string|null;customerEmail:string|null;amount:number;method:'SePay'|'external_refund'|'bank_transfer';status:'confirmed'|'refunded'|'pending';reference:string;createdAt:string;href:string};
export type PaymentPage={items:PaymentEntry[];summary:{received:number;refunded:number;pending:number;count:number};page:number;pageSize:number;pageCount:number;total:number};
export function paymentFilter(params:URLSearchParams){
 const q=(params.get('q')??'').trim();const kind=params.get('kind')??'all';const status=params.get('status')??'all';
 if(q.length>100||!['all','receipt','refund','pending'].includes(kind)||!['all','pending','confirmed','refunded'].includes(status))throw new CommerceError('Bộ lọc giao dịch không hợp lệ.');
 function integer(name:string,fallback:number,max:number){const raw=params.get(name);if(raw===null)return fallback;if(!/^\d+$/.test(raw)||Number(raw)<1||Number(raw)>max)throw new CommerceError('Phân trang không hợp lệ.');return Number(raw);}
 return{q,kind,status,page:integer('page',1,1000000),pageSize:integer('pageSize',12,50)};
}
