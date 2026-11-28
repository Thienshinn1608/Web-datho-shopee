import assert from 'node:assert/strict';
import test from 'node:test';
import { allocateDiscount,couponCode,PromotionError,validatePromotion } from '../../lib/promotions/types.ts';
const input={code:'SAVE20',name:'Synthetic promotion',discountType:'fixed',discountValue:5000,maxDiscount:null,minSubtotal:10000,totalLimit:10,perUserLimit:1,startsAt:'2026-11-18T00:00:00Z',endsAt:'2026-11-20T00:00:00Z',productKind:'all',productIds:[],status:'active'};
test('promotion validation rejects unsafe scope, unbounded values and free-order percentages',()=>{
  assert.equal(couponCode(' save20 '),'SAVE20');
  for(const value of [null,[],{code:'SAVE20'},"' OR 1=1 --",'x','X'.repeat(41)]) assert.throws(()=>couponCode(value),PromotionError);
  assert.equal(validatePromotion(input).startsAt,'2026-11-18T00:00:00.000Z');
  for(const change of [{discountValue:'5000'},{discountValue:-1},{discountType:'percentage',discountValue:100},{maxDiscount:2000},{perUserLimit:11},{startsAt:'yesterday'},{startsAt:'2026-02-30T00:00:00Z'},{startsAt:'2026-02-28T24:00:00Z'},{endsAt:input.startsAt},{status:'archived'},{productIds:['invalid']},{name:'x\u0000y'}]) assert.throws(()=>validatePromotion({...input,...change}),PromotionError);
  assert.equal(validatePromotion({...input,startsAt:'2026-11-18T07:00:00+07:00'}).startsAt,'2026-11-18T00:00:00.000Z');
});
test('integer discount allocation preserves sums, scopes and deterministic largest remainders',()=>{
  const lines=[{productId:'b',subtotalAmount:20000,eligible:true},{productId:'a',subtotalAmount:30001,eligible:true},{productId:'c',subtotalAmount:90000,eligible:false}];
  assert.deepEqual(allocateDiscount(lines,15000),[6000,9000,0]);
  for(let amount=0;amount<=101;amount++) {const result=allocateDiscount([{productId:'b',subtotalAmount:50,eligible:true},{productId:'a',subtotalAmount:51,eligible:true}],amount);assert.equal(result.reduce((a,b)=>a+b,0),amount);assert.ok(result.every((value,index)=>value>=0 && value<=[50,51][index]));}
  assert.deepEqual(allocateDiscount([{productId:'b',subtotalAmount:1,eligible:true},{productId:'a',subtotalAmount:1,eligible:true}],1),[0,1]);
  assert.deepEqual(allocateDiscount([{productId:'a',subtotalAmount:499999999999,eligible:true},{productId:'b',subtotalAmount:500000000001,eligible:true}],999999999999),[499999999999,500000000000]);
  assert.throws(()=>allocateDiscount(lines,50002),PromotionError);
});
