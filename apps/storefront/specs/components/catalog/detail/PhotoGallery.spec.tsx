import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PhotoGallery } from '../../../../src/components/catalog/detail/PhotoGallery';
import { photo } from '../../../lib/catalog/builders';

const photos = [
  photo({ file: 'smok-1.jpg', alt: 'Smok z przodu' }),
  photo({ file: 'smok-2.jpg', alt: 'Smok z boku' }),
  photo({ file: 'smok-3.jpg', alt: 'Smok z tyłu' }),
] as const;

function mainPhoto(): HTMLElement {
  // Thumbnails are decorative inside their buttons, so the only img is the main one.
  return screen.getByRole('img');
}

/** A large photo layer in the frame (thumbnails carry no data-photo). */
function layer(container: HTMLElement, file: string): HTMLElement {
  const img = container.querySelector<HTMLElement>(`[data-photo="${file}"]`);
  if (!img) throw new Error(`No layer for ${file}`);
  return img;
}

/** next/image reports a load only after the image decodes, a microtask later. */
async function loadLayer(container: HTMLElement, file: string, alt: string) {
  fireEvent.load(layer(container, file));
  await waitFor(() => expect(mainPhoto().getAttribute('alt')).toBe(alt));
}

describe('PhotoGallery', () => {
  it('shows a single photo with no thumbnail row', () => {
    render(<PhotoGallery photos={[photos[0]]} />);
    expect(mainPhoto().getAttribute('alt')).toBe('Smok z przodu');
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('starts on the cover, with a thumbnail button for every photo', () => {
    render(<PhotoGallery photos={photos} />);
    expect(mainPhoto().getAttribute('alt')).toBe('Smok z przodu');
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Zdjęcie 1 z 3: Smok z przodu',
      'Zdjęcie 2 z 3: Smok z boku',
      'Zdjęcie 3 z 3: Smok z tyłu',
    ]);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'true',
      'false',
      'false',
    ]);
  });

  it('keeps the current photo up until the chosen one has loaded', async () => {
    const { container } = render(<PhotoGallery photos={photos} />);
    const stage = container.querySelector('[aria-busy]');
    fireEvent.click(screen.getByRole('button', { name: /Zdjęcie 3 z 3/ }));

    // Chosen at once, shown when ready: the cover stays and the frame is busy.
    expect(
      screen
        .getByRole('button', { name: /Zdjęcie 3 z 3/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(mainPhoto().getAttribute('alt')).toBe('Smok z przodu');
    expect(stage?.getAttribute('aria-busy')).toBe('true');

    await loadLayer(container, 'smok-3.jpg', 'Smok z tyłu');
    expect(mainPhoto().getAttribute('src')).toContain('smok-3.jpg');
    expect(stage?.getAttribute('aria-busy')).toBe('false');
  });

  it('keeps the cover loaded underneath, hidden from assistive technology', async () => {
    const { container } = render(<PhotoGallery photos={photos} />);
    fireEvent.click(screen.getByRole('button', { name: /Zdjęcie 2 z 3/ }));
    await loadLayer(container, 'smok-2.jpg', 'Smok z boku');
    // The cover is still there underneath, hidden from assistive technology.
    expect(layer(container, 'smok-1.jpg').getAttribute('alt')).toBe('');
  });

  it('goes back to the cover at once', async () => {
    const { container } = render(<PhotoGallery photos={photos} />);
    fireEvent.click(screen.getByRole('button', { name: /Zdjęcie 2 z 3/ }));
    await loadLayer(container, 'smok-2.jpg', 'Smok z boku');
    fireEvent.click(screen.getByRole('button', { name: /Zdjęcie 1 z 3/ }));
    expect(mainPhoto().getAttribute('alt')).toBe('Smok z przodu');
    expect(
      container.querySelector('[aria-busy]')?.getAttribute('aria-busy'),
    ).toBe('false');
  });

  it('shows an already loaded photo at once when chosen again', async () => {
    const { container } = render(<PhotoGallery photos={photos} />);
    fireEvent.click(screen.getByRole('button', { name: /Zdjęcie 2 z 3/ }));
    await loadLayer(container, 'smok-2.jpg', 'Smok z boku');
    fireEvent.click(screen.getByRole('button', { name: /Zdjęcie 1 z 3/ }));
    fireEvent.click(screen.getByRole('button', { name: /Zdjęcie 2 z 3/ }));
    expect(mainPhoto().getAttribute('alt')).toBe('Smok z boku');
  });

  it('starts loading a photo when its thumbnail is hovered or focused', () => {
    const { container } = render(<PhotoGallery photos={photos} />);
    expect(container.querySelector('[data-photo="smok-2.jpg"]')).toBeNull();
    fireEvent.pointerEnter(
      screen.getByRole('button', { name: /Zdjęcie 2 z 3/ }),
    );
    expect(container.querySelector('[data-photo="smok-2.jpg"]')).not.toBeNull();
    fireEvent.focus(screen.getByRole('button', { name: /Zdjęcie 3 z 3/ }));
    expect(container.querySelector('[data-photo="smok-3.jpg"]')).not.toBeNull();
    // Warming up does not change the photo on show.
    expect(mainPhoto().getAttribute('alt')).toBe('Smok z przodu');
  });

  it('server-renders thumbnails as links to the full photos, so they work without JavaScript', () => {
    const html = renderToStaticMarkup(<PhotoGallery photos={photos} />);
    expect(html).not.toContain('<button');
    expect(html).toContain('href="/photos/smok-2.jpg"');
    expect(html).toContain('aria-label="Zdjęcie 2 z 3: Smok z boku"');
  });
});
