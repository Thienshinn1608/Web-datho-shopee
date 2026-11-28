import { ReferralError,referralInteger } from './types.ts';
export function referralPagination(params:URLSearchParams){const integer=(key:string,fallback:number,max:number)=>{const value=params.get(key);if(value===null||value==='')return fallback;if(!/^\d{1,7}$/.test(value))throw new ReferralError('Phân trang không hợp lệ.');return referralInteger(Number(value),'Phân trang',1,max);};return {page:integer('page',1,1000000),pageSize:integer('pageSize',20,50)};}

