'use client';
import {useEffect} from 'react';
import {useRouter} from 'next/navigation';
export default function AdminLegacyRedirect({commerce=false}:{commerce?:boolean}) {const router=useRouter();useEffect(()=>{const paths:Record<string,string>={'#san-pham-so':'/admin/products','#xu-ly-don':'/admin/orders','#bao-hanh-hoan-tien':'/admin/warranties','#thue-bao':'/admin/subscriptions','#dau-vet-van-hanh':'/admin/audit','#kho-hang':'/admin/inventory','#danh-sach-yeu-cau':'/admin/requests'};const target=paths[window.location.hash];if(target||commerce)router.replace(target||'/admin/products');},[commerce,router]);return null;}
