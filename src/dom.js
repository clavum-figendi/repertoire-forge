// Repainting by difference. Views are written as HTML text; instead of replacing the page with it, only what
// changed is touched. The rest keeps its layout and scroll position, and the browser has next to nothing to do.
//
// `data-key` names an element that keeps its identity when its neighbours come and go; another key means
// another element. The content of an element marked `data-live` is left to the code that looks after it.
const template = document.createElement('template');

/** Make `root` contain what `html` says. */
export function paint(root, html) {
  template.innerHTML = html;
  children(root, template.content);
  for (const field of root.querySelectorAll('input, textarea, select')) resetField(field);
}

const keyOf = node => node?.dataset?.key;
const findKey = (node, key) => { while (node && keyOf(node) !== key) node = node.nextSibling; return node; };

function children(node, want) {
  let at = node.firstChild;
  for (let next = want.firstChild, after; next; next = after) {
    after = next.nextSibling;
    const key = keyOf(next);
    if (at && key !== undefined && keyOf(at) !== key) {
      const found = findKey(at, key);
      // New among elements that stay; otherwise whatever lies in between has gone.
      if (!found && findKey(after, keyOf(at))) { node.insertBefore(next, at); continue; }
      while (found && at !== found) at = drop(at);
    }
    if (!at) { node.append(next); continue; }
    const here = at;
    at = at.nextSibling;
    if (here.nodeName !== next.nodeName || here.type !== next.type || here.id !== next.id || keyOf(here) !== key) here.replaceWith(next);
    else if (here.nodeType !== Node.ELEMENT_NODE) { if (here.data !== next.data) here.data = next.data; }
    else if (!here.isEqualNode(next)) { attributes(here, next); if (next.dataset.live === undefined) children(here, next); }
  }
  while (at) at = drop(at);
}
const drop = node => { const next = node.nextSibling; node.remove(); return next; };

function attributes(node, want) {
  for (const { name, value } of want.attributes) if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  if (node.attributes.length !== want.attributes.length) for (const name of node.getAttributeNames()) if (!want.hasAttribute(name)) node.removeAttribute(name);
}

/** A field shows what the markup says, as a newly written one would. */
function resetField(field) {
  if (field.nodeName === 'SELECT') { const chosen = Math.max(0, [...field.options].findLastIndex(option => option.defaultSelected)); if (field.selectedIndex !== chosen) field.selectedIndex = chosen; }
  else if (field.type === 'checkbox' || field.type === 'radio') { if (field.checked !== field.defaultChecked) field.checked = field.defaultChecked; }
  else if (field.value !== field.defaultValue) field.value = field.defaultValue;
}
