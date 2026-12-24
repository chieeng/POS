import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { PageTitle } from './page-chrome';
import { PageChromeContext } from './page-chrome-context';
import { Alert } from './ui/alert';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';

/** The owner, Dec 19, 2026: names are shown whole, never cut with "…". */
it('a long name in the top bar is smaller and wraps, instead of being cut', () => {
  const bar = document.body.appendChild(document.createElement('div'));
  const title = (text: string) => (
    <MemoryRouter>
      <PageChromeContext.Provider value={{ title: bar, notices: null, done: null }}>
        <PageTitle backTo="/products">{text}</PageTitle>
      </PageChromeContext.Provider>
    </MemoryRouter>
  );
  const { rerender } = render(title('Stock-in'));
  expect(screen.getByRole('heading')).toHaveClass('text-[20px]');
  rerender(title('Maria Concepcion Villanueva-Bautista'));
  const heading = screen.getByRole('heading', { name: 'Maria Concepcion Villanueva-Bautista' });
  expect(heading).toHaveClass('text-[14px]');
  expect(heading.className).not.toMatch(/truncate|line-clamp/);
  bar.remove();
});

// The owner, Dec 24, 2026: every warning, error and result sits at the top, on one line.
describe('notices inside a pop-up', () => {
  it('an error written under the form shows at the top of its own pop-up', () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogTitle>Add a supplier</DialogTitle>
          <DialogDescription>Its name.</DialogDescription>
          <Alert variant="danger">That didn’t save. Try again.</Alert>
        </DialogContent>
      </Dialog>,
    );
    const dialog = screen.getByRole('dialog');
    const alert = within(dialog).getByRole('alert');
    const title = within(dialog).getByRole('heading', { name: 'Add a supplier' });
    expect(alert.compareDocumentPosition(title)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});
