import { render } from '@testing-library/react';
import { VillageRow } from '../../../src/components/shell/VillageRow';

describe('VillageRow', () => {
  it('is decoration only, hidden from assistive technology', () => {
    const { container } = render(<VillageRow />);
    const row = container.firstElementChild;
    expect(row).not.toBeNull();
    expect(row?.getAttribute('aria-hidden')).toBe('true');
    expect(row?.childNodes.length).toBe(0);
  });
});
