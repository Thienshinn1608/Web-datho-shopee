'use client';

import type {CommerceClaim,CommerceDashboard,CommerceOrder,CommerceProduct,CommerceSubscription} from '@/lib/commerce/types';
import type {AdminPermission} from '@/lib/admin/rbac';
import {usePreferences} from '@/app/_components/layout/PreferencesProvider';
import Link from 'next/link';
import AdminCategoryManager from './AdminCategoryManager';
import AdminOperations from './AdminOperations';
import AdminProductManager from './AdminProductManager';
import AdminLegacyReconciliation,{type LegacyReconciliation} from './AdminLegacyReconciliation';
import {useCommerceData} from './client';
import styles from './AdminManagement.module.css';

type AdminData={dashboard:CommerceDashboard;orders:CommerceOrder[];claims:CommerceClaim[];subscriptions:CommerceSubscription[];products:CommerceProduct[];reconciliations?:LegacyReconciliation[]};
export default function AdminCommerce({sandbox=false,permissions=[],mode='products',initialOrder='',initialCustomer='',initialPage=1,tab='products'}:{sandbox?:boolean;permissions?:readonly AdminPermission[];mode?:'products'|'inventory'|'orders'|'subscriptions';initialOrder?:string;initialCustomer?:string;initialPage?:number;tab?:'products'|'categories'}){
  const {t}=usePreferences();const page=mode==='orders'?initialPage:1;const {data,error,loading,refresh}=useCommerceData<AdminData>('/api/admin/commerce?page='+page);const canInventory=permissions.includes('inventory.write');
  function pageHref(next:number){const query=new URLSearchParams({page:String(next)});if(initialOrder)query.set('order',initialOrder);return '/admin/orders?'+query.toString();}
  return <div className={styles.root} aria-busy={loading}>
    {(mode==='products'||mode==='inventory')&&<div className={styles.actions}>
      <nav className={styles.tabs+' '+styles.catalogTabs} aria-label={t('Danh mục quản lý sản phẩm')}>
        <Link aria-current={mode==='products'&&tab==='products'?'page':undefined} href="/admin/products">{t('Sản phẩm & tồn kho')}</Link>
        <Link aria-current={mode==='products'&&tab==='categories'?'page':undefined} href="/admin/products?tab=categories">{t('Danh mục')}</Link>
      </nav>
    </div>}
    {loading&&<div className={styles.state} role="status"><p>{t('Đang tải dữ liệu quản trị…')}</p><span className={styles.skeleton}/><span className={styles.skeleton}/><span className={styles.skeleton}/></div>}
    {error&&<div className={styles.error} role="alert"><span>{t(error)}</span><button type="button" disabled={loading} onClick={()=>void refresh()}>{t('Thử lại')}</button></div>}
    {mode==='products'&&tab==='categories'&&<AdminCategoryManager canWrite={permissions.includes('products.write')}/>}
    {data&&<>
      {mode==='inventory'&&<><div className={styles.stats}><div><span>{t('Kho có sẵn')}</span><strong>{data.dashboard.availableUnits}</strong></div><div><span>{t('Đang giữ')}</span><strong>{data.dashboard.reservedUnits}</strong></div><div><span>{t('Sản phẩm đang bán')}</span><strong>{data.dashboard.activeProducts}</strong></div><div><span>{t('Sản phẩm sắp hết')}</span><strong>{data.dashboard.lowStockProducts.length}</strong></div></div>{data.dashboard.lowStockProducts.length>0&&<p className={styles.scope}>{t('Kho sắp hết')}: {data.dashboard.lowStockProducts.map(product=>product.name+' ('+product.availableCount+')').join(', ')}.</p>}</>}
      {((mode==='products'&&tab==='products')||mode==='inventory')&&<AdminProductManager products={data.products} onRefresh={refresh} sandbox={sandbox} canManageProducts={permissions.includes('products.write')} canManageInventory={canInventory} inventoryOnly={mode==='inventory'}/>}
      {mode==='inventory'&&<AdminLegacyReconciliation reconciliations={data.reconciliations||[]} onRefresh={refresh} canWrite={canInventory}/>}
      {(mode==='orders'||mode==='subscriptions')&&<AdminOperations orders={data.orders} claims={data.claims} subscriptions={data.subscriptions} onRefresh={refresh} canFulfill={permissions.includes('orders.write')} mode={mode} initialOrder={initialOrder} initialCustomer={initialCustomer}/>}
      {mode==='orders'&&<nav className={styles.tabs} aria-label={t('Nhóm dữ liệu đơn hàng')}><span>{t('Nhóm đơn hàng')} {page} · {t('Tối đa 100 đơn mỗi nhóm')}</span>{loading||page<=1?<button className="commerce-button secondary" type="button" disabled>{t('Nhóm trước')}</button>:<Link className="commerce-button secondary" href={pageHref(page-1)} scroll={false}>{t('Nhóm trước')}</Link>}{loading||data.orders.length<100?<button className="commerce-button secondary" type="button" disabled>{t('Nhóm sau')}</button>:<Link className="commerce-button secondary" href={pageHref(page+1)} scroll={false}>{t('Nhóm sau')}</Link>}</nav>}
    </>}
  </div>;
}
