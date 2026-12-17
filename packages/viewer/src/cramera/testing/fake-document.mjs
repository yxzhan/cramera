/**
 * Just enough of the DOM for the viewer's and the plugins' parts to build and update
 * their elements in Node: elements with children, attributes, data attributes, text,
 * classes, inline style, form state, listeners, focus and scroll requests, modal dialogs,
 * and a stand-in for local storage.
 */

// %% elements

export class FakeElement {
  /**
   * @param {string} tagName The element's tag.
   * @param {FakeDocument} ownerDocument The document that created the element.
   */
  constructor(tagName, ownerDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.parentElement = null;
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.textContent = '';
    this.value = '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.style = new FakeStyle();
    this.classList = new FakeClassList();
    this.files = [];
    this.clicks = 0;
    this.scrollRequests = [];
  }

  append(...children) {
    for (const given of children) {
      const child = typeof given === 'string' ? Object.assign(new FakeElement('#text', this.ownerDocument), { textContent: given }) : given;
      child.parentElement = this;
      this.children.push(child);
    }
  }

  prepend(...children) {
    const existing = this.children;
    this.children = [];
    this.append(...children);
    this.children.push(...existing);
  }

  after(...siblings) {
    const parent = this.parentElement;
    const index = parent.children.indexOf(this);
    const following = parent.children.splice(index + 1);
    parent.append(...siblings);
    parent.children.push(...following);
  }

  replaceChildren(...children) {
    this.children = [];
    this.append(...children);
  }

  insertBefore(child, reference) {
    child.remove();
    const index = reference === null ? this.children.length : this.children.indexOf(reference);
    child.parentElement = this;
    this.children.splice(index, 0, child);
    return child;
  }

  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }

  click() {
    this.clicks += 1;
    this.dispatch('click');
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  showModal() {
    this.open = true;
  }

  close(returnValue = '') {
    if (!this.open) return;
    this.open = false;
    this.returnValue = returnValue;
    this.dispatch('close');
  }

  scrollIntoView(options) {
    this.scrollRequests.push(options);
  }

  dispatch(type, event = {}) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener({ target: this, preventDefault() {}, ...event });
  }

  listenerCount(type) {
    return this.listeners.get(type)?.size ?? 0;
  }

  /**
   * @param {function(FakeElement): boolean} predicate Selects elements.
   * @returns {Array<FakeElement>} Every descendant the predicate selects, in document order.
   */
  findAll(predicate) {
    const found = [];
    for (const child of this.children) {
      if (predicate(child)) found.push(child);
      found.push(...child.findAll(predicate));
    }
    return found;
  }

  /**
   * @param {FakeElement} other Another element.
   * @returns {boolean} Whether both have the same tag, classes, text, data and other
   *   attributes, style, image source and equal children, as the DOM's `isEqualNode`.
   */
  isEqualNode(other) {
    if (!other || other.tagName !== this.tagName) return false;
    const own = (element) => JSON.stringify([element.className ?? '', element.textContent, element.dataset, [...element.attributes], element.style, element.src ?? null, element.alt ?? null, element.open ?? null, element.hidden]);
    if (own(this) !== own(other) || this.children.length !== other.children.length) return false;
    return this.children.every((child, index) => child.isEqualNode(other.children[index]));
  }

  /**
   * @returns {string} The text of the element and its descendants.
   */
  get innerText() {
    return [this.textContent, ...this.children.map((child) => child.innerText)].join('');
  }
}

/**
 * Inline style: properties set directly, and custom properties through `setProperty`,
 * both read back as plain fields.
 */
class FakeStyle {
  setProperty(name, value) {
    this[name] = String(value);
  }

  removeProperty(name) {
    const value = this[name] ?? '';
    delete this[name];
    return value;
  }

  getPropertyValue(name) {
    return this[name] ?? '';
  }
}

class FakeClassList {
  constructor() {
    this.names = new Set();
  }

  add(...names) {
    names.forEach((name) => this.names.add(name));
  }

  remove(...names) {
    names.forEach((name) => this.names.delete(name));
  }

  toggle(name, force) {
    const present = force ?? !this.names.has(name);
    if (present) this.names.add(name);
    else this.names.delete(name);
    return present;
  }

  contains(name) {
    return this.names.has(name);
  }
}

// %% document

export class FakeDocument {
  constructor() {
    this.documentElement = new FakeElement('html', this);
    this.head = new FakeElement('head', this);
    this.body = new FakeElement('body', this);
    this.documentElement.append(this.head, this.body);
    this.activeElement = this.body;
    this.listeners = new Map();
  }

  createElement(tagName) {
    return new FakeElement(tagName, this);
  }

  createElementNS(namespace, tagName) {
    const element = new FakeElement(tagName, this);
    element.namespaceURI = namespace;
    element.tagName = tagName;
    return element;
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type, event = {}) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener({ preventDefault() {}, ...event });
  }

  listenerCount(type) {
    return this.listeners.get(type)?.size ?? 0;
  }
}

// %% storage

export class FakeStorage {
  constructor() {
    this.items = new Map();
  }

  getItem(key) {
    return this.items.has(key) ? this.items.get(key) : null;
  }

  setItem(key, value) {
    this.items.set(key, String(value));
  }

  removeItem(key) {
    this.items.delete(key);
  }
}
