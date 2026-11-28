import test from 'node:test';
import assert from 'node:assert/strict';
import {CommerceError,isCommerceError} from '../../lib/commerce/types.ts';
test('domain error identity survives separately bundled constructors without exposing arbitrary failures',()=>{
 const branded=new CommerceError('Safe validation error',409);assert.ok(isCommerceError(branded));
 const otherBundle=new Error('Other bundle validation');Object.defineProperty(otherBundle,Symbol.for('thienstore.commerce.error'),{value:true});Object.assign(otherBundle,{name:'CommerceError',status:400});assert.ok(isCommerceError(otherBundle));assert.equal(otherBundle instanceof CommerceError,false);
 assert.equal(isCommerceError(Object.assign(new Error('Database detail'),{status:400})),false);
 assert.equal(isCommerceError({message:'Untrusted',status:400}),false);
 assert.equal(isCommerceError(new CommerceError('Invalid status',200)),false);
 assert.ok(!JSON.stringify(branded).includes('thienstore.commerce.error'));
});
