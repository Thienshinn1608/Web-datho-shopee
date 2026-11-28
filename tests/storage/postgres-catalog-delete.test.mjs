import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {allocatePostgresSandbox} from '../../scripts/qa/postgres-sandbox.mjs';
import {createPostgresCommerceStore} from '../../lib/storage/postgres-commerce.ts';
import {createPostgresCategoryStore} from '../../lib/storage/postgres-categories.ts';
import {createPostgresLegacyStore} from '../../lib/storage/postgres-legacy.ts';

test('catalog removals preserve stored data and validate concurrent edits',{timeout:60000},async t=>{
  const sandbox=await allocatePostgresSandbox();const {pool}=sandbox;t.after(()=>sandbox.close());
  const commerce=createPostgresCommerceStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
  const categories=createPostgresCategoryStore(pool);const legacy=createPostgresLegacyStore(pool,{salesConfiguration:()=>({paymentSandbox:'true'})});
  const category=()=>categories.saveCategory({slug:'delete-qa-'+randomUUID(),name:'Danh mục thử',description:'',active:true,sortOrder:1});
  const product=(categoryId=null)=>commerce.saveProduct({slug:'delete-qa-'+randomUUID(),name:'Sản phẩm thử',description:'Mô tả',kind:'digital',fulfillment:'manual',price:20000,durationDays:0,warrantyDays:7,active:true,categoryId});

  await t.test('product disappears from public/admin lists but remains in PostgreSQL with its translation rows',async()=>{
    const item=await product();await assert.rejects(commerce.deleteProduct(item.id,'2000-01-01T00:00:00.000Z'),e=>e.status===409);
    await commerce.deleteProduct(item.id,item.updatedAt);assert.equal(await commerce.getProduct(item.id),null);assert.equal(await commerce.getProduct(item.slug,true),null);
    assert.ok(!(await commerce.listProducts(true)).some(row=>row.id===item.id));
    const row=(await pool.query('SELECT deleted_at,active FROM commerce_products WHERE id=$1',[item.id])).rows[0];assert.ok(row.deleted_at);assert.equal(row.active,false);
    assert.equal((await pool.query('SELECT count(*)::int AS total FROM commerce_product_translation_fields WHERE product_id=$1',[item.id])).rows[0].total,2);
    await assert.rejects(commerce.saveProduct({...item,name:'Cannot revive'},item.id),e=>e.status===404);
    await assert.rejects(commerce.deleteProduct(item.id,item.updatedAt),e=>e.status===404);
  });

  await t.test('existing cart remains readable and removable after the product is removed',async()=>{
    const item=await product();const userId=randomUUID();
    await pool.query("INSERT INTO users(id,name,phone,password_hash) VALUES($1,'Synthetic cart customer',$2,'unused-test-only')",[userId,'09'+String(Date.now()).slice(-8)]);
    await pool.query('INSERT INTO commerce_cart_items(user_id,product_id,quantity) VALUES($1,$2,1)',[userId,item.id]);
    await commerce.deleteProduct(item.id,item.updatedAt);const cart=await commerce.getCart(userId);
    assert.equal(cart.items.length,1);assert.equal(cart.items[0].product.active,false);
    assert.equal((await commerce.setCartItem(userId,item.id,0)).items.length,0);
  });

  await t.test('category with live products is protected and an unused category can be removed',async()=>{
    const group=await category();const item=await product(group.id);
    await assert.rejects(categories.deleteCategory(group.id,group.version),e=>e.status===409);
    await commerce.deleteProduct(item.id,item.updatedAt);await categories.deleteCategory(group.id,group.version);
    assert.ok(!(await categories.listCategories()).some(row=>row.id===group.id));
    const retained=(await pool.query('SELECT category_id FROM commerce_products WHERE id=$1',[item.id])).rows[0];assert.equal(retained.category_id,group.id);
    await assert.rejects(categories.saveCategory({...group,expectedVersion:group.version},group.id),e=>e.status===404);
    await assert.rejects(product(group.id),e=>e.status===409);
  });

  await t.test('category deletion requires the current version',async()=>{
    const group=await category();const updated=await categories.saveCategory({...group,name:'Updated',expectedVersion:group.version},group.id);
    await assert.rejects(categories.deleteCategory(group.id,group.version),e=>e.status===409);
    await categories.deleteCategory(group.id,updated.version);
  });

  await t.test('voucher deletion preserves row, blocks reserved stock, and can be restored by an explicit stock update',async()=>{
    await legacy.setVoucherInventory('40',5);await pool.query("UPDATE voucher_inventory SET reserved_count=1 WHERE voucher='40'");
    await assert.rejects(legacy.deleteVoucherInventory('40',5),e=>e.status===409);
    await assert.rejects(legacy.setVoucherInventory('40',0));
    await pool.query("UPDATE voucher_inventory SET reserved_count=0 WHERE voucher='40'");
    await assert.rejects(legacy.deleteVoucherInventory('40',4),e=>e.status===409);
    let rows=await legacy.deleteVoucherInventory('40',5);let item=rows.find(row=>row.voucher==='40');assert.equal(item.deleted,true);assert.equal(item.availableCount,0);
    await assert.rejects(legacy.deleteVoucherInventory('40',0),e=>e.status===404);
    rows=await legacy.setVoucherInventory('40',7);item=rows.find(row=>row.voucher==='40');assert.equal(item.deleted,false);assert.equal(item.availableCount,7);
    assert.equal((await pool.query("SELECT count(*)::int AS total FROM commerce_audit WHERE action IN('product.deleted','category.deleted','voucher.deleted')")).rows[0].total,6);
  });
});
