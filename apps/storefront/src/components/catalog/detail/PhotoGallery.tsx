'use client';

import Image from 'next/image';
import type { Photo, Photos } from '../../../lib/catalog';
import { photoSrc } from '../../../lib/catalog/presentation';
import { useHydrated } from '../../../lib/useHydrated';
import styles from './Detail.module.css';
import { usePhotoSwitch } from './usePhotoSwitch';
import type { PhotoSwitch } from './usePhotoSwitch';

// The frame is at most 40rem tall at 3:4, so at most 30rem wide.
const LARGE_SIZES = '(max-width: 767px) 100vw, 30rem';

interface PhotoGalleryProps {
  readonly photos: Photos;
}

/**
 * The main photo and a thumbnail for every photo. Without JavaScript each
 * thumbnail links to the full photo; once the page is interactive the
 * thumbnails are buttons that swap the main photo in place.
 */
export function PhotoGallery({ photos }: PhotoGalleryProps) {
  const photoSwitch = usePhotoSwitch();
  return (
    <div className={styles.gallery}>
      <Stage photos={photos} photoSwitch={photoSwitch} />
      {photos.length > 1 && (
        <Thumbnails photos={photos} photoSwitch={photoSwitch} />
      )}
    </div>
  );
}

interface PartProps {
  readonly photos: Photos;
  readonly photoSwitch: PhotoSwitch;
}

/**
 * A fixed frame (sized by CSS) with each photo as a layer cropped to fill it.
 * The cover is always mounted (the page's LCP); other photos mount when first
 * warmed or chosen, and show only once loaded.
 */
function Stage({ photos, photoSwitch }: PartProps) {
  const { shown, chosen, mounted, loaded } = photoSwitch;
  const busy = chosen !== shown;
  return (
    <div className={styles.stage} aria-busy={busy}>
      {[0, ...mounted].map((index) => {
        const photo = photos[index] ?? photos[0];
        return (
          <Layer
            key={photo.file}
            photo={photo}
            visible={index === shown}
            cover={index === 0}
            onLoad={() => loaded(index)}
          />
        );
      })}
      {busy && <span className={styles.spinner} aria-hidden="true" />}
    </div>
  );
}

interface LayerProps {
  readonly photo: Photo;
  readonly visible: boolean;
  readonly cover: boolean;
  readonly onLoad: () => void;
}

function Layer({ photo, visible, cover, onLoad }: LayerProps) {
  return (
    <Image
      src={photoSrc(photo)}
      alt={visible ? photo.alt : ''}
      data-photo={photo.file}
      width={photo.width}
      height={photo.height}
      sizes={LARGE_SIZES}
      loading="eager"
      fetchPriority={cover ? 'high' : 'auto'}
      onLoad={onLoad}
      className={`${styles.layer} ${visible ? styles.layerShown : ''}`}
    />
  );
}

function Thumbnails({ photos, photoSwitch }: PartProps) {
  const hydrated = useHydrated();
  const { chosen, choose, warm } = photoSwitch;
  return (
    <ul className={styles.thumbs}>
      {photos.map((photo, index) => {
        const label = `Zdjęcie ${index + 1} z ${photos.length}: ${photo.alt}`;
        return (
          <li key={photo.file}>
            {hydrated ? (
              <button
                type="button"
                className={styles.thumbControl}
                aria-label={label}
                aria-pressed={index === chosen}
                onClick={() => choose(index)}
                onPointerEnter={() => warm(index)}
                onFocus={() => warm(index)}
              >
                <Thumbnail photo={photo} />
              </button>
            ) : (
              <a
                className={styles.thumbControl}
                href={photoSrc(photo)}
                aria-label={label}
              >
                <Thumbnail photo={photo} />
              </a>
            )}
          </li>
        );
      })}
    </ul>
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
