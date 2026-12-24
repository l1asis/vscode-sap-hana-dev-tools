/** Searches in long token lists that do not start at their beginning. Pure TypeScript, no `vscode` import. */

/** The index of the first item at `from` or later that passes `test`, or `-1`. */
export function indexFrom<T>(items: readonly T[], from: number, test: (item: T) => boolean): number {
  for (let i = Math.max(from, 0); i < items.length; i++) if (test(items[i])) return i;
  return -1;
}

/** The tokens of `tokens`, in the order of the text, that lie in `[start, end]`. */
export function tokensWithin<T extends { readonly start: number; readonly end: number }>(tokens: readonly T[], start: number, end: number): T[] {
  /** The first index whose token passes `test`, which the tokens after it pass too. */
  const first = (test: (t: T) => boolean): number => {
    let lo = 0;
    let hi = tokens.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (test(tokens[mid])) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };
  return tokens.slice(first((t) => t.start >= start), first((t) => t.end > end));
}
