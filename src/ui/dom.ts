// Minimal DOM construction helper. The game UI is framework-free; React is
// used only as the mount shell Spicetify requires (see app/entry-spicetify.ts).

type Child = Node | string | number | null | undefined | false;
type Props = Record<string, string | number | boolean | EventListener | undefined>;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props | null = null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === false) continue;
      if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (key === "className") {
        node.className = String(value);
      } else {
        node.setAttribute(key, value === true ? "" : String(value));
      }
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}

/**
 * Scrolls `target` to the top of its nearest scrollable ancestor only.
 * (Element.scrollIntoView also scrolls every outer container, including
 * overflow-hidden ones, which shifts the whole client out of place.)
 */
export function scrollToInContainer(target: HTMLElement, offset = 12, smooth = true): void {
  let box: HTMLElement | null = target.parentElement;
  while (box) {
    const oy = getComputedStyle(box).overflowY;
    if ((oy === "auto" || oy === "scroll") && box.scrollHeight > box.clientHeight) break;
    box = box.parentElement;
  }
  if (!box) return;
  const top = target.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - offset;
  box.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" });
}

/**
 * Where floating layers (menus, dialogs, pickers) go: the app root, which
 * carries the theme's colour and font variables; the page body only outside the app.
 */
export function overlayHost(): HTMLElement {
  return document.querySelector<HTMLElement>(".smania-root") ?? document.body;
}
