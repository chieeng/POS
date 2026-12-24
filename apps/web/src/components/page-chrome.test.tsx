import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it } from 'vitest';
import { PageTitle } from './page-chrome';
import { PageChromeContext } from './page-chrome-context';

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
