import { useCallback, useEffect, useState, type RefObject } from 'react';

/** Words someone marked on a page, the paragraph they stand in, and where a button beside them belongs. */
export type Highlight = { text: string; around: string; left: number; top: number };
const MOST = 2_000;
const squeeze = (value: string) => value.replace(/\s+/g, ' ').trim();

/** The text of the paragraph or claim a selection starts in, so a short highlight keeps its sentence. */
function aroundOf(range: Range) {
  const start = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer as Element : range.startContainer.parentElement;
  return squeeze(start?.closest('p, li, blockquote, article, h1, h2, h3')?.textContent ?? '').slice(0, 3_000);
}
/** The words marked, without what only belongs to the page, such as the number of a source. */
function wordsOf(range: Range) {
  const part = range.cloneContents();
  for (const element of part.querySelectorAll('[data-unquoted]')) element.remove();
  return squeeze(part.textContent ?? '');
}

/**
 * Text marked inside `scope`, with a place just below its last line for a
 * button of `width`. `read` gives it at once, for a button that is pressed
 * while something is marked.
 */
export function useHighlight(scope: RefObject<HTMLElement | null>, width: number) {
  const [spot, setSpot] = useState<Highlight | null>(null);
  const read = useCallback((): Highlight | null => {
    const selection = document.getSelection();
    const root = scope.current;
    if (!selection || selection.isCollapsed || !selection.rangeCount || !root) return null;
    const range = selection.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return null;
    const text = wordsOf(range);
    if (text.length < 3) return null;
    const box = range.getBoundingClientRect();
    const left = Math.min(Math.max(8, box.left + box.width / 2 - width / 2), globalThis.innerWidth - width - 8);
    return { text: text.slice(0, MOST), around: aroundOf(range), left, top: Math.min(box.bottom + 8, globalThis.innerHeight - 52) };
  }, [scope, width]);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setSpot(read()));
    };
    const settle = () => setTimeout(update, 0);
    const clear = () => { if (document.getSelection()?.isCollapsed) setSpot(null); };
    document.addEventListener('mouseup', settle);
    document.addEventListener('keyup', settle);
    document.addEventListener('touchend', settle);
    document.addEventListener('selectionchange', clear);
    globalThis.addEventListener('scroll', update, true);
    globalThis.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('mouseup', settle);
      document.removeEventListener('keyup', settle);
      document.removeEventListener('touchend', settle);
      document.removeEventListener('selectionchange', clear);
      globalThis.removeEventListener('scroll', update, true);
      globalThis.removeEventListener('resize', update);
    };
  }, [read]);
  return { spot, read, clear: useCallback(() => setSpot(null), []) };
}
