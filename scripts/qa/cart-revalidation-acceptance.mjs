import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { withQaPostgres } from './postgres-assertions.mjs';

export async function checkCartRevalidation({ check, request, status, admin, other, sandbox, privacyConsentVersion, termsVersion }) {
  await check('checkout rejects stale multi-quantity carts after digital-to-subscription edits without writing or reserving', async () => {
    const input = { slug: 'cart-kind-revalidation-fixture', name: 'Synthetic cart kind fixture', description: '', kind: 'digital', fulfillment: 'instant', price: 17000, durationDays: 0, warrantyDays: 7, active: true };
    const product = status(await request('/api/admin/products', { method: 'POST', actor: admin, data: input }), 200).product;
    status(await request('/api/admin/products/' + product.id + '/inventory', { method: 'POST', actor: admin, data: { payloads: ['SYNTHETIC-KIND-CHANGE-1', 'SYNTHETIC-KIND-CHANGE-2'] } }), 200);
    status(await request('/api/cart', { method: 'PUT', actor: other, data: { productId: product.id, quantity: 2 } }), 200);
    status(await request('/api/admin/products', { method: 'POST', actor: admin, data: { ...input, id: product.id, kind: 'subscription', durationDays: 30 } }), 200);
    const read = callback => withQaPostgres(sandbox, callback);
    const before = (await read(async db => ({
      orders: (await db.prepare("SELECT COUNT(*) AS n FROM commerce_orders").get()).n,
      items: (await db.prepare("SELECT COUNT(*) AS n FROM commerce_order_items").get()).n,
      units: (await db.prepare("SELECT id,status,item_id FROM commerce_inventory WHERE product_id=$1 ORDER BY id").all(product.id)),
    })));
    const key = randomUUID(); const options = { method: 'POST', actor: other, headers: { 'Idempotency-Key': key }, data: { privacyConsentVersion, termsVersion } };
    const rejected = status(await request('/api/checkout', options), 400); assert.match(rejected.error, /Mỗi thuê bao được mua riêng/);
    assert.deepEqual((await read(async db => ({
      orders: (await db.prepare("SELECT COUNT(*) AS n FROM commerce_orders").get()).n,
      items: (await db.prepare("SELECT COUNT(*) AS n FROM commerce_order_items").get()).n,
      units: (await db.prepare("SELECT id,status,item_id FROM commerce_inventory WHERE product_id=$1 ORDER BY id").all(product.id)),
    }))), before);
    const cart = status(await request('/api/cart', { actor: other }), 200).cart;
    assert.equal(cart.items.length, 1); assert.equal(cart.items[0].quantity, 2);
    status(await request('/api/cart', { method: 'PUT', actor: other, data: { productId: product.id, quantity: 1 } }), 200);
    const { order } = status(await request('/api/checkout', options), 200);
    assert.equal(order.totalAmount, input.price); assert.equal(order.items[0].quantity, 1); assert.equal(order.items[0].kind, 'subscription'); assert.equal(order.items[0].durationDays, 30);
    status(await request('/api/orders/' + order.id + '/cancel', { method: 'POST', actor: other, data: {} }), 200);
  });
}
