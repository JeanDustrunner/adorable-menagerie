'use client';

import Image from 'next/image';
import { useState } from 'react';
import type { Photo, Photos } from '../../../lib/catalog';
import { photoSrc } from '../../../lib/catalog/presentation';
import { useHydrated } from '../../../lib/useHydrated';
import styles from './Detail.module.css';

interface PhotoGalleryProps {
  readonly photos: Photos;
}

/**
 * The main photo (the cover first, the page's LCP) and a thumbnail for every
 * photo. Without JavaScript each thumbnail links to the full photo; once the page
 * is interactive the thumbnails are buttons that swap the main photo in place.
 */
export function PhotoGallery({ photos }: PhotoGalleryProps) {
  const [selected, setSelected] = useState(0);
  const hydrated = useHydrated();
  const current = photos[selected] ?? photos[0];

  return (
    <div className={styles.gallery}>
      <Image
        key={current.file}
        src={photoSrc(current)}
        alt={current.alt}
        width={current.width}
        height={current.height}
        sizes="(max-width: 767px) 100vw, 50vw"
        loading="eager"
        fetchPriority={selected === 0 ? 'high' : 'auto'}
        className={styles.cover}
      />
      {photos.length > 1 && (
        <ul className={styles.thumbs}>
          {photos.map((photo, index) => {
            const label = `Zdjęcie ${index + 1} z ${photos.length}: ${photo.alt}`;
            const thumb = <Thumbnail photo={photo} />;
            return (
              <li key={photo.file}>
                {hydrated ? (
                  <button
                    type="button"
                    className={styles.thumbControl}
                    aria-label={label}
                    aria-pressed={index === selected}
                    onClick={() => setSelected(index)}
                  >
                    {thumb}
                  </button>
                ) : (
                  <a
                    className={styles.thumbControl}
                    href={photoSrc(photo)}
                    aria-label={label}
                  >
                    {thumb}
                  </a>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** Decorative inside its control, which carries the name. */
function Thumbnail({ photo }: { readonly photo: Photo }) {
  return (
    <Image
      src={photoSrc(photo)}
      alt=""
      width={photo.width}
      height={photo.height}
      sizes="5rem"
      className={styles.thumb}
    />
  );
}
