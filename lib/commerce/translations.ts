import type {CommerceProduct} from './types.ts';

export const catalogLanguages=[{code:'en',name:'English'}] as const;
export type CatalogLocale='en';
export type CatalogEntity='product'|'category';
export const productTextFields=[
  {key:'name',label:'Tên sản phẩm',sourceLimit:150,limit:300},
  {key:'description',label:'Mô tả',sourceLimit:5000,limit:12000},
] as const;
export type ProductTextField=typeof productTextFields[number]['key'];
export type TranslationFields=Record<ProductTextField,string>;
export type TranslationSource={id:string;hash:string;fields:TranslationFields;hashes:Record<ProductTextField,string>};
export type CatalogTranslation={field:ProductTextField;locale:'en';text:string;origin:'auto'|'manual';status:'queued'|'processing'|'ready'|'failed';sourceHash:string;stale:boolean;version:number;attempts:number;errorCode:string;updatedAt:string};
export type ProductTranslationData={source:TranslationSource;translations:CatalogTranslation[];status:'missing'|'queued'|'processing'|'ready'|'failed'};
export function productText(product:Pick<CommerceProduct,'name'|'description'>):TranslationFields{
  return {name:product.name,description:product.description};
}
export function isCatalogLocale(value:unknown):value is CatalogLocale{return value==='en';}
export function resolveCatalogLocale(value:unknown):'vi'|'en'{return value==='en'?'en':'vi';}
export function isProductTextField(value:string):value is ProductTextField{return productTextFields.some(field=>field.key===value);}
