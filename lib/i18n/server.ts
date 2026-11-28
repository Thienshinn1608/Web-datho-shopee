import { cookies } from 'next/headers';
import type {Metadata} from 'next';
import { localeCookie, resolveLocale, resolveTheme, themeCookie, translator } from './index';

export async function getServerPreferences() {
  const cookieStore = await cookies();
  return {
    locale: resolveLocale(cookieStore.get(localeCookie)?.value),
    theme: resolveTheme(cookieStore.get(themeCookie)?.value),
  };
}

/** Localize static browser titles and descriptions using the same persisted preference. */
export async function localizeMetadata(metadata:Metadata):Promise<Metadata> {
  const {locale}=await getServerPreferences();
  const t=translator(locale);
  return {...metadata,title:typeof metadata.title==='string'?t(metadata.title):metadata.title,description:typeof metadata.description==='string'?t(metadata.description):metadata.description};
}
