'use client';

import Image from 'next/image';
import { useState } from 'react';
import styles from './HomeHeroArtwork.module.css';

/** Full-bleed studio obsidian hero scene; text and controls remain native UI. */
export default function HomeHeroArtwork() {
  const [failed, setFailed] = useState(false);
  return (
    <div className={styles.artwork} aria-hidden="true">
      {!failed && (
        <Image
          src="/hero-flagship.webp?v=2"
          alt=""
          fill
          unoptimized
          sizes="(max-width: 900px) 100vw, 95vw"
          loading="eager"
          fetchPriority="high"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}
