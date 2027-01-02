import { useSyncExternalStore } from 'react';

/** The same width as in style.css, where a line takes one row instead of two. */
const WIDE = '(min-width: 62rem)';

/** How many lines a page holds, so that it shows without scrolling: one number for a wide screen, one for a phone. */
export function usePageSize(wide: number, narrow: number) {
  return useSyncExternalStore(
    (change) => {
      const media = window.matchMedia(WIDE);
      media.addEventListener('change', change);
      return () => media.removeEventListener('change', change);
    },
    () => (window.matchMedia(WIDE).matches ? wide : narrow),
  );
}

/**
 * How many lines of `row` pixels fit under the `reserved` pixels of the rest of the page, and `least` on a screen too
 * short for them.
 */
type Fit = { least: number; reserved: number; row: number };

/** Like `usePageSize`, for a page that shows more lines on a taller screen. */
export function useFittingSize(wide: Fit, narrow: Fit) {
  return useSyncExternalStore(
    (change) => {
      window.addEventListener('resize', change);
      return () => window.removeEventListener('resize', change);
    },
    () => {
      const { least, reserved, row } = window.matchMedia(WIDE).matches ? wide : narrow;
      return Math.max(least, Math.floor((window.innerHeight - reserved) / row));
    },
  );
}

/** The buttons under a list shown by pages. `page` counts from 0, and the first one holds the newest. */
export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  if (pages < 2) return null;
  // Not `disabled`: the button would lose the keyboard focus at either end.
  return (
    <div className="pager">
      <button type="button" aria-disabled={page === 0} onClick={() => onPage(Math.max(0, page - 1))}>
        Newer
      </button>
      <button type="button" aria-disabled={page === pages - 1} onClick={() => onPage(Math.min(pages - 1, page + 1))}>
        Older
      </button>
    </div>
  );
}
