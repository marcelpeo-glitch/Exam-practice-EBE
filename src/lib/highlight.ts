// Text highlighter based on the CSS Custom Highlight API: it paints ranges without changing the page, so React and
// KaTeX keep working. Browsers without the API do not get the button.
const NAME = 'pg-hl';
interface Registry {
  set(name: string, h: unknown): void;
  delete(name: string): void;
}
const registry = (globalThis.CSS as unknown as { highlights?: Registry } | undefined)?.highlights;
const HighlightCtor = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;

export const highlightSupported = !!registry && typeof HighlightCtor === 'function';
export const clearHighlights = () => registry?.delete(NAME);
export const showHighlights = (ranges: Range[]) => {
  if (registry && HighlightCtor) registry.set(NAME, new HighlightCtor(...ranges));
};
