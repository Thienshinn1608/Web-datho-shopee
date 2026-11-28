'use client';

import Image from 'next/image';
import { useState } from 'react';
import type { CommerceProduct, ProductMedia } from '@/lib/commerce/types';
import { usePreferences } from '@/app/_components/layout/PreferencesProvider';
import { productThumbnail } from './product-media';
import styles from './ProductCatalog.module.css';

const palettes = [styles.artOrange, styles.artRed, styles.artTeal, styles.artGreen, styles.artBlue, styles.artViolet];

type BrandKey = 'netflix' | 'spotify' | 'youtube' | 'chatgpt' | 'canva' | 'microsoft';

function detectBrand(name: string): BrandKey | null {
  const lower = name.toLowerCase();
  if (lower.includes('netflix')) return 'netflix';
  if (lower.includes('spotify')) return 'spotify';
  if (lower.includes('youtube')) return 'youtube';
  if (lower.includes('chatgpt') || lower.includes('openai')) return 'chatgpt';
  if (lower.includes('canva')) return 'canva';
  if (lower.includes('microsoft') || lower.includes('office') || lower.includes('365')) return 'microsoft';
  return null;
}

function BrandGlyph({ brand }: { brand: BrandKey }) {
  if (brand === 'netflix') return <svg viewBox="0 0 32 32" className={styles.brandGlyph} aria-hidden="true"><path d="M9 5h4.6l5.4 13.8V5H23v22h-4.4L13 13.2V27H9V5Z" fill="#e50914"/></svg>;
  if (brand === 'spotify') return <svg viewBox="0 0 32 32" className={styles.brandGlyph} aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#1db954"/><path d="M10.5 13.2c3.8-1.1 8.5-.9 11.7.8M11.3 16.9c3.1-.8 6.8-.6 9.4.7M12.2 20.4c2.4-.6 5.2-.4 7.2.6" fill="none" stroke="#0b1f12" strokeWidth="2.1" strokeLinecap="round"/></svg>;
  if (brand === 'youtube') return <svg viewBox="0 0 32 32" className={styles.brandGlyph} aria-hidden="true"><rect x="3" y="7" width="26" height="18" rx="5.5" fill="#ff0033"/><path d="m13.5 12.2 7 3.8-7 3.8v-7.6Z" fill="#fff"/></svg>;
  if (brand === 'chatgpt') return <svg viewBox="0 0 32 32" className={styles.brandGlyph} aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#10a37f" fillOpacity="0.18" stroke="#10a37f" strokeWidth="1.6"/><path d="M16 7.5 18.6 13.4 24.5 16l-5.9 2.6L16 24.5l-2.6-5.9L7.5 16l5.9-2.6Z" fill="#19c37d"/></svg>;
  if (brand === 'canva') return <svg viewBox="0 0 32 32" className={styles.brandGlyph} aria-hidden="true"><circle cx="16" cy="16" r="12" fill="#00c4cc"/><path d="M20.2 12.2a5.5 5.5 0 1 0 0 7.6" fill="none" stroke="#fff" strokeWidth="2.8" strokeLinecap="round"/></svg>;
  return <svg viewBox="0 0 32 32" className={styles.brandGlyph} aria-hidden="true"><rect x="5" y="5" width="10" height="10" rx="1.5" fill="#f25022"/><rect x="17" y="5" width="10" height="10" rx="1.5" fill="#7fba00"/><rect x="5" y="17" width="10" height="10" rx="1.5" fill="#00a4ef"/><rect x="17" y="17" width="10" height="10" rx="1.5" fill="#ffb900"/></svg>;
}

const brandClass: Record<BrandKey, string> = {
  netflix: styles.brandNetflix,
  spotify: styles.brandSpotify,
  youtube: styles.brandYoutube,
  chatgpt: styles.brandChatgpt,
  canva: styles.brandCanva,
  microsoft: styles.brandMicrosoft,
};

/** Render configured media, retaining a crafted brand or neutral identity when no image is available. */
export default function ProductArtwork({ product, image, fit = 'cover' }: { product: Pick<CommerceProduct, 'id' | 'name' | 'kind' | 'media'>; image?: ProductMedia | null; fit?: 'cover' | 'contain' }) {
  const { t } = usePreferences();
  const [failedUrl, setFailedUrl] = useState('');
  const media = image === undefined ? productThumbnail(product) : image;
  const hash = [...product.id].reduce((value, character) => value + character.charCodeAt(0), 0);
  const initials = product.name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0] || '').join('').toLocaleUpperCase('vi-VN');
  if (media && media.url !== failedUrl) return <div className={`${styles.productArtwork} ${styles.mediaArtwork}`} data-ui-artwork><Image unoptimized src={media.url} alt={media.alt || product.name} width={media.width || 800} height={media.height || 600} style={{ objectFit: fit }} onError={() => setFailedUrl(media.url)} /></div>;
  const brand = detectBrand(product.name);
  if (brand) {
    return <div className={`${styles.productArtwork} ${styles.brandTile} ${brandClass[brand]}`} data-ui-artwork aria-hidden="true">
      <BrandGlyph brand={brand} />
    </div>;
  }
  return <div className={`${styles.productArtwork} ${palettes[hash % palettes.length]}`} data-ui-artwork aria-hidden="true">
    <span className={styles.artOrbit} />
    <span className={styles.artMonogram}>{initials}</span>
    <span className={styles.artKind}>{t('Tài khoản')}</span>
  </div>;
}
