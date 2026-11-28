import { useState } from 'react';

export interface PhotoSwitch {
  /** The photo on show; it changes only once the chosen photo has loaded. */
  readonly shown: number;
  /** The photo the visitor picked last. */
  readonly chosen: number;
  /** Large photos (other than the cover) that are, or were, loading. */
  readonly mounted: readonly number[];
  readonly choose: (index: number) => void;
  readonly warm: (index: number) => void;
  readonly loaded: (index: number) => void;
}

const COVER = 0;

/**
 * Which photo a gallery shows. Choosing a photo keeps the current one up until
 * the new one has loaded; warming (hover or focus on a thumbnail) starts loading
 * early. The cover is always loaded, because it is rendered from the start.
 */
export function usePhotoSwitch(): PhotoSwitch {
  const [shown, setShown] = useState(COVER);
  const [chosen, setChosen] = useState(COVER);
  const [mounted, setMounted] = useState<readonly number[]>([]);
  const [ready, setReady] = useState<readonly number[]>([COVER]);

  function warm(index: number) {
    if (index !== COVER && !mounted.includes(index)) {
      setMounted([...mounted, index]);
    }
  }

  function choose(index: number) {
    setChosen(index);
    if (ready.includes(index)) setShown(index);
    else warm(index);
  }

  function loaded(index: number) {
    if (!ready.includes(index)) setReady([...ready, index]);
    if (index === chosen) setShown(index);
  }

  return { shown, chosen, mounted, choose, warm, loaded };
}
