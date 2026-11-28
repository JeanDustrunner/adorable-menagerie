import { fireEvent, render, screen } from '@testing-library/react';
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

  it('shows the chosen thumbnail as the main photo, and can go back', () => {
    render(<PhotoGallery photos={photos} />);
    fireEvent.click(screen.getByRole('button', { name: /Zdjęcie 3 z 3/ }));
    expect(mainPhoto().getAttribute('alt')).toBe('Smok z tyłu');
    expect(mainPhoto().getAttribute('src')).toContain('smok-3.jpg');
    expect(
      screen
        .getByRole('button', { name: /Zdjęcie 3 z 3/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: /Zdjęcie 1 z 3/ }));
    expect(mainPhoto().getAttribute('alt')).toBe('Smok z przodu');
  });

  it('server-renders thumbnails as links to the full photos, so they work without JavaScript', () => {
    const html = renderToStaticMarkup(<PhotoGallery photos={photos} />);
    expect(html).not.toContain('<button');
    expect(html).toContain('href="/photos/smok-2.jpg"');
    expect(html).toContain('aria-label="Zdjęcie 2 z 3: Smok z boku"');
  });
});
