'use client';

import Image from 'next/image';
import type { Photo, Photos } from '../../../lib/catalog';
import { photoSrc } from '../../../lib/catalog/presentation';
import { useHydrated } from '../../../lib/useHydrated';
import styles from './Detail.module.css';
import { usePhotoSwitch } from './usePhotoSwitch';
import type { PhotoSwitch } from './usePhotoSwitch';

const LARGE_SIZES = '(max-width: 767px) 100vw, 50vw';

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
 * The cover always stays in the flow and sets the frame's size (the page's LCP),
 * so switching never moves the layout. Other photos are layered on top, fitted
 * inside the same frame, and shown only once loaded.
 */
function Stage({ photos, photoSwitch }: PartProps) {
  const { shown, chosen, mounted, loaded } = photoSwitch;
  const [cover] = photos;
  const busy = chosen !== shown;
  return (
    <div className={styles.stage} aria-busy={busy}>
      <Image
        src={photoSrc(cover)}
        alt={shown === 0 ? cover.alt : ''}
        data-photo={cover.file}
        width={cover.width}
        height={cover.height}
        sizes={LARGE_SIZES}
        loading="eager"
        fetchPriority="high"
        className={styles.cover}
      />
      {mounted.map((index) => (
        <Layer
          key={photos[index]?.file ?? index}
          photo={photos[index] ?? cover}
          visible={index === shown}
          onLoad={() => loaded(index)}
        />
      ))}
      {busy && <span className={styles.spinner} aria-hidden="true" />}
    </div>
  );
}

interface LayerProps {
  readonly photo: Photo;
  readonly visible: boolean;
  readonly onLoad: () => void;
}

function Layer({ photo, visible, onLoad }: LayerProps) {
  return (
    <Image
      src={photoSrc(photo)}
      alt={visible ? photo.alt : ''}
      data-photo={photo.file}
      width={photo.width}
      height={photo.height}
      sizes={LARGE_SIZES}
      loading="eager"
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
