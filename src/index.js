import { getVirtualRange, normalizeVirtualListOptions } from "./core.js";

// Keep the spacer and row positions within the browser's layout limits.
const MAX_SCROLL_HEIGHT = 16_000_000;

export default function virtualList(Alpine) {
  Alpine.directive(
    "virtual-list",
    (el, { expression }, { cleanup, effect, evaluateLater }) => {
      const evaluate = evaluateLater(expression || "{}");
      const template = Array.from(el.children).find(
        (child) => child.localName === "template",
      );

      if (!template) {
        warn("x-virtual-list requires a child <template> to render each row.");
        return;
      }

      const mount = document.createElement("div");
      const state = {
        options: normalizeVirtualListOptions(),
        range: getVirtualRange({
          itemCount: 0,
          itemHeight: 40,
          viewportHeight: 0,
          scrollTop: 0,
        }),
        nodesByKey: new Map(),
        frame: null,
        destroyed: false,
      };

      prepareContainer(el, template, mount);

      const requestRender = () => {
        if (state.frame !== null || state.destroyed) return;

        state.frame = requestAnimationFrame(() => {
          state.frame = null;
          renderWindow(Alpine, el, template, mount, state);
        });
      };

      const onScroll = () => requestRender();
      el.addEventListener("scroll", onScroll, { passive: true });

      const observer =
        typeof ResizeObserver === "function"
          ? new ResizeObserver(requestRender)
          : null;

      observer?.observe(el);

      effect(() => {
        evaluate((value) => {
          state.options = normalizeVirtualListOptions(value);
          requestRender();
        });
      });

      cleanup(() => {
        state.destroyed = true;
        el.removeEventListener("scroll", onScroll);
        observer?.disconnect();

        if (state.frame !== null) cancelAnimationFrame(state.frame);

        for (const record of state.nodesByKey.values()) {
          destroyRecord(Alpine, record);
        }

        state.nodesByKey.clear();
        mount.remove();
        template.hidden = false;
      });
    },
  ).before("for");
}

if (typeof document !== "undefined") {
  if (window.Alpine) {
    window.Alpine.plugin(virtualList);
  } else {
    document.addEventListener("alpine:init", () => {
      window.Alpine.plugin(virtualList);
    });
  }
}

export { getVirtualRange, normalizeVirtualListOptions };

function prepareContainer(el, template, mount) {
  template.hidden = true;
  mount.setAttribute("data-virtual-list-mount", "");
  mount.style.position = "relative";
  mount.style.width = "100%";
  mount.style.minHeight = "100%";
  mount.style.height = "0px";

  if (getComputedStyle(el).overflowY === "visible") {
    el.style.overflowY = "auto";
  }

  if (getComputedStyle(el).position === "static") {
    el.style.position = "relative";
  }

  el.append(mount);
}

function renderWindow(Alpine, el, template, mount, state) {
  const { items, itemHeight, overscan } = state.options;
  const totalHeight = items.length * itemHeight;
  mount.style.height = `${Math.min(totalHeight, MAX_SCROLL_HEIGHT)}px`;

  const viewportHeight = el.clientHeight;
  const scrollTop = Math.max(0, el.scrollTop);
  const maxScrollTop = el.scrollHeight - viewportHeight;
  const maxVirtualScrollTop = totalHeight - viewportHeight;
  let virtualScrollTop = scrollTop;
  let offset = 0;

  if (maxScrollTop > 0 && maxVirtualScrollTop > maxScrollTop + 1) {
    const physicalTop = Math.min(scrollTop, maxScrollTop);
    // Scroll dimensions are rounded, while scrollTop can be fractional.
    const atEnd = physicalTop > 0 && maxScrollTop - physicalTop <= 1;
    const progress = atEnd ? 1 : physicalTop / maxScrollTop;
    virtualScrollTop = progress * maxVirtualScrollTop;
    offset = physicalTop - virtualScrollTop;
  }

  const range = getVirtualRange({
    itemCount: items.length,
    itemHeight,
    viewportHeight,
    scrollTop: virtualScrollTop,
    overscan,
  });

  state.range = range;

  const activeKeys = new Set();

  for (let index = range.start; index < range.end; index += 1) {
    const item = items[index];
    const key = getItemKey(state.options, item, index);
    const top = index * itemHeight + offset;
    activeKeys.add(key);

    const existingRecord = state.nodesByKey.get(key);
    if (existingRecord) {
      updateRecord(existingRecord, state.options, item, index);
      positionRecord(existingRecord, top, itemHeight);
      continue;
    }

    const record = createRecord(Alpine, template, state.options, item, index);
    positionRecord(record, top, itemHeight);
    state.nodesByKey.set(key, record);
    Alpine.mutateDom(() => {
      mount.append(record.node);
      Alpine.initTree(record.node);
    });
  }

  for (const [key, record] of state.nodesByKey) {
    if (activeKeys.has(key)) continue;

    destroyRecord(Alpine, record);
    state.nodesByKey.delete(key);
  }
}

function createRecord(Alpine, template, options, item, index) {
  const fragment = template.content.cloneNode(true);
  const firstElement = fragment.firstElementChild;

  if (!firstElement) {
    throw new Error("x-virtual-list template must contain one root element.");
  }

  const node = firstElement;
  const scope = Alpine.reactive
    ? Alpine.reactive(createScope(options, item, index))
    : createScope(options, item, index);

  node.setAttribute("data-virtual-list-item", "");
  node.style.position = "absolute";
  node.style.top = "0px";
  node.style.left = "0";
  node.style.right = "0";
  node.style.width = "100%";
  node.style.boxSizing = "border-box";
  node.style.willChange = "transform";

  // Inherit the surrounding Alpine scope from the original template location
  // so virtualized rows can still see parent component state and methods.
  Alpine.addScopeToNode(node, scope, template);

  return { node, scope };
}

function updateRecord(record, options, item, index) {
  record.scope[options.as] = item;
  record.scope[options.indexAs] = index;
  record.scope.virtual = createVirtualMeta(index);
}

function positionRecord(record, top, itemHeight) {
  record.node.style.height = `${itemHeight}px`;
  record.node.style.transform = `translateY(${top}px)`;
}

function destroyRecord(Alpine, record) {
  Alpine.destroyTree?.(record.node);
  record.node.remove();
}

function createScope(options, item, index) {
  return {
    [options.as]: item,
    [options.indexAs]: index,
    virtual: createVirtualMeta(index),
  };
}

function createVirtualMeta(index) {
  return {
    index,
    odd: index % 2 === 1,
    even: index % 2 === 0,
  };
}

function getItemKey(options, item, index) {
  if (typeof options.key === "function") return options.key(item, index);
  if (
    typeof options.key === "string" &&
    item &&
    item[options.key] !== undefined
  ) {
    return item[options.key];
  }

  return index;
}

function warn(message) {
  if (typeof console !== "undefined")
    console.warn(`[alpine-virtual-list] ${message}`);
}
