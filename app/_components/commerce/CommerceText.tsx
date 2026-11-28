'use client';

import { usePreferences } from '@/app/_components/layout/PreferencesProvider';

/** Translate static copy passed through a server-rendered commerce page. */
export default function CommerceText({ children }: { children: string }) {
  const { t } = usePreferences();
  return t(children);
}
