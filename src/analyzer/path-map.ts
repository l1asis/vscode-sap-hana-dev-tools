/**
 * A map by path or URI that knows which of its keys lie below a folder without looking through all of them
 * (docs/specs/diagnostics/workspace-index.md §4.2, Deleted folders). No `vscode` import.
 */
export class PathMap<V> extends Map<string, V> {
  /** For each folder with a key at any depth below it: the keys and such folders directly in it. */
  private readonly inside = new Map<string, Set<string>>();

  constructor(private readonly separator = '/') {
    super();
  }

  override set(key: string, value: V): this {
    if (!this.has(key)) this.link(key);
    return super.set(key, value);
  }

  override delete(key: string): boolean {
    if (!super.delete(key)) return false;
    this.unlink(key);
    return true;
  }

  override clear(): void {
    super.clear();
    this.inside.clear();
  }

  /** Whether a key is `path` or lies below it. `path` has no separator at its end. */
  hasUnder(path: string): boolean {
    return this.has(path) || this.inside.has(path);
  }

  /** The keys that are `path` or lie below it, as a list of their own. */
  keysUnder(path: string): string[] {
    const keys: string[] = [];
    const open = [path];
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      if (this.has(at)) keys.push(at);
      for (const child of this.inside.get(at) ?? []) open.push(child);
    }
    return keys;
  }

  private parentOf(path: string): string | undefined {
    const cut = path.lastIndexOf(this.separator);
    return cut < 0 ? undefined : path.slice(0, cut);
  }

  private link(key: string): void {
    let child = key;
    for (let parent = this.parentOf(child); parent !== undefined; parent = this.parentOf(child)) {
      const children = this.inside.get(parent);
      if (children) {
        // the folders above are there since the first key below them
        children.add(child);
        return;
      }
      this.inside.set(parent, new Set([child]));
      child = parent;
    }
  }

  private unlink(key: string): void {
    let child = key;
    for (let parent = this.parentOf(child); parent !== undefined; parent = this.parentOf(child)) {
      if (this.hasUnder(child)) return;
      const children = this.inside.get(parent);
      children?.delete(child);
      if (children?.size) return;
      this.inside.delete(parent);
      child = parent;
    }
  }
}
