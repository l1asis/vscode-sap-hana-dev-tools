/** A small stand-in for the elements of a webview page, for the tests that run a compiled webview script. */

export interface FakeEvent {
  readonly type: string;
  target: FakeElement;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  readonly [key: string]: unknown;
}
export type Listener = (e: FakeEvent) => void;

/** The part of an element that the scripts use. Selectors: `*`, a tag name, `#id`, `.class`, `[attribute="value"]` and lists of them. */
export class FakeElement {
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Listener[]>();
  children: FakeElement[] = [];
  parent: FakeElement | undefined;
  readonly dataset: Record<string, string> = {};
  clientWidth = 800;
  clientHeight = 600;
  hidden = false;
  disabled = false;
  checked = false;
  title = '';
  value = '';
  textContent = '';
  scrollTop = 0;
  scrollLeft = 0;
  readonly style: Record<string, string> = {};
  constructor(readonly tagName = 'div') {}
  get parentElement(): FakeElement | null {
    return this.parent ?? null;
  }
  get firstChild(): FakeElement | null {
    return this.children[0] ?? null;
  }

  readonly classList = {
    list: (): string[] => (this.getAttribute('class') ?? '').split(' ').filter((c) => c),
    contains: (c: string): boolean => this.classList.list().includes(c),
    add: (...names: string[]): void => this.setAttribute('class', [...new Set([...this.classList.list(), ...names])].join(' ')),
    remove: (...names: string[]): void => this.setAttribute('class', this.classList.list().filter((c) => !names.includes(c)).join(' ')),
    toggle: (c: string, on: boolean): void => (on ? this.classList.add(c) : this.classList.remove(c)),
  };

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child: FakeElement, before: FakeElement | null): FakeElement {
    child.parent = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
    return child;
  }
  /** A deep copy without the listeners, as the browser makes it. */
  cloneNode(): FakeElement {
    const copy = new FakeElement(this.tagName);
    for (const [k, v] of this.attributes) copy.setAttribute(k, v);
    copy.textContent = this.textContent;
    for (const c of this.children) copy.appendChild(c.cloneNode());
    return copy;
  }
  replaceChildren(...next: FakeElement[]): void {
    this.children = [];
    for (const c of next) this.appendChild(c);
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  matches(selector: string): boolean {
    return selector.split(',').some((part) => {
      const s = part.trim();
      if (s === '*' || s === this.tagName) return true;
      if (s.startsWith('#')) return this.getAttribute('id') === s.slice(1);
      const attribute = /^\[([\w-]+)="(.*)"\]$/.exec(s);
      if (attribute) return this.getAttribute(attribute[1]) === attribute[2];
      return /^(?:\.[\w-]+)+$/.test(s) && s.slice(1).split('.').every((c) => this.classList.contains(c));
    });
  }
  closest(selector: string): FakeElement | null {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
  }
  querySelectorAll(selector: string): FakeElement[] {
    return this.children.flatMap((c) => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  getBoundingClientRect(): { left: number; top: number } {
    return { left: 0, top: 0 };
  }
  getContext(): unknown {
    return { font: '', measureText: (t: string) => ({ width: t.length * 6 }) };
  }
  focus(): void {}
  scrollIntoView(): void {}
  setPointerCapture(): void {}
  releasePointerCapture(): void {}
  hasPointerCapture(): boolean {
    return false;
  }

  /** Sends an event to this element's listeners, then to its ancestors'. A disabled one gets no click. */
  send(type: string, init: Record<string, unknown> = {}, target: FakeElement = this): FakeEvent {
    // the browser sends no click to a disabled button
    let stopped = type === 'click' && target.disabled;
    const event: FakeEvent = {
      button: 0, clientX: 0, clientY: 0, pointerId: 1, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
      ...init,
      type,
      target,
      defaultPrevented: false,
      preventDefault: () => (event.defaultPrevented = true),
      stopPropagation: () => (stopped = true),
    };
    for (let e: FakeElement | undefined = target; e && !stopped; e = e.parent) for (const l of e.listeners.get(type) ?? []) l(event);
    return event;
  }
}
