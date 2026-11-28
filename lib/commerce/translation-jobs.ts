import {after} from 'next/server';
import type {NextRequest} from 'next/server';
import {getStore} from '../storage/runtime';
import {localeCookie} from '../i18n';
import {resolveCatalogLocale} from './translations';
import {translationOptions} from './translation-provider';

// Serialize callbacks in this server process; each save retains its own queued work.
const jobState=globalThis as typeof globalThis&{__thienstoreTranslationJob?:Promise<void>};
export function requestCatalogLocale(request:NextRequest){
  return resolveCatalogLocale(request.nextUrl.searchParams.get('locale')??request.cookies.get(localeCookie)?.value);
}
export function scheduleCatalogTranslations(productId:string){
  if(!translationOptions().configured)return;
  after(async()=>{
    const work=(jobState.__thienstoreTranslationJob??Promise.resolve()).then(async()=>{
      try{await getStore().translations.processQueue(6,undefined,{productId});}
      catch{console.error('Catalog translation worker unavailable.');}
    });
    jobState.__thienstoreTranslationJob=work;
    await work;
    if(jobState.__thienstoreTranslationJob===work)delete jobState.__thienstoreTranslationJob;
  });
}
