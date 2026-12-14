import { jest } from "@jest/globals";
import { Window } from "happy-dom";

const builds = ["module", "CDN"];

test.each(builds)("%s rows initialize in the parent scope", async (build) => {
  const window = new Window({ url: "http://localhost" });
  window.document.body.innerHTML = `
    <div
      id="component"
      x-data="{
        options: [
          { label: 'Alpha', value: 'alpha' },
          { label: 'Beta', value: 'beta' }
        ],
        selectedOption: { label: 'Beta', value: 'beta' },
        setSelectedOption(option) {
          this.selectedOption = option
        }
      }"
    >
      <div id="selected" x-text="selectedOption.label"></div>
      <div
        id="viewport"
        x-virtual-list="{ items: options, itemHeight: 44, as: 'item', key: 'value' }"
      >
        <div>
          <template x-if="false"><span>Unrelated template</span></template>
        </div>
        <template>
          <button
            type="button"
            class="option"
            x-init="$dispatch('row-init', { root: $root?.id, closest: $el.closest('#component')?.id })"
            x-on:click="setSelectedOption(item)"
            x-bind:class="selectedOption && selectedOption.value === item.value ? 'is-selected' : ''"
            x-bind:data-selected="selectedOption && selectedOption.value === item.value ? 'yes' : 'no'"
          >
            <span x-text="item.label"></span>
          </button>
        </template>
      </div>
    </div>
  `;

  const viewport = window.document.getElementById("viewport");
  Object.defineProperty(viewport, "clientHeight", { value: 88 });
  const initializedRows = [];
  window.document
    .getElementById("component")
    .addEventListener("row-init", (event) => {
      initializedRows.push({
        ...event.detail,
        top: event.target.style.top,
        transform: event.target.style.transform,
      });
    });

  await withAlpine(window, build, async ({ renderFrame }) => {
    const options = [...window.document.querySelectorAll(".option")];
    expect(options).toHaveLength(2);
    expect(initializedRows).toEqual([
      {
        root: "component",
        closest: "component",
        top: "0px",
        transform: "translateY(0px)",
      },
      {
        root: "component",
        closest: "component",
        top: "0px",
        transform: "translateY(44px)",
      },
    ]);
    expect(options[1].getAttribute("data-selected")).toBe("yes");
    expect(window.document.getElementById("selected").textContent).toBe("Beta");

    options[0].dispatchEvent(
      new window.MouseEvent("click", { bubbles: true, cancelable: true }),
    );

    await renderFrame();

    const updatedOptions = [...window.document.querySelectorAll(".option")];
    expect(updatedOptions[0].getAttribute("data-selected")).toBe("yes");
    expect(updatedOptions[1].getAttribute("data-selected")).toBe("no");
    expect(window.document.getElementById("selected").textContent).toBe(
      "Alpha",
    );
  });
});

describe.each(builds)("%s scroll geometry", (build) => {
  test.each([
    {
      scenario: "the plugin cap alone",
      itemCount: 1_000_000,
      browserLimit: Infinity,
      spacerHeight: 16_000_000,
    },
    {
      scenario: "a lower browser cap",
      itemCount: 1_000_000,
      browserLimit: 12_000_000,
      spacerHeight: 16_000_000,
    },
    {
      scenario: "a browser cap below the plugin threshold",
      itemCount: 200_000,
      browserLimit: 8_000_000,
      spacerHeight: 10_800_000,
    },
  ])(
    "renders the full visible window with $scenario",
    async ({ itemCount, browserLimit, spacerHeight }) => {
      const { window, viewport, getMount } = createList({
        itemCount,
        browserLimit,
      });

      await withAlpine(window, build, async ({ renderFrame }) => {
        expect(getMount().style.height).toBe(`${spacerHeight}px`);
        expectRows(viewport, { first: 0, count: 10, top: 0 });

        const bottom = viewport.scrollHeight - viewport.clientHeight;
        scrollTo(viewport, bottom / 2);
        await renderFrame();
        expectRows(viewport, {
          first: itemCount / 2 - 5,
          count: 10,
          top: bottom / 2,
        });

        scrollTo(viewport, bottom - 2);
        await renderFrame();
        expect(
          viewport.querySelector(`[data-index="${itemCount - 11}"]`),
        ).not.toBeNull();

        for (const top of [bottom - 1, bottom - 0.5, bottom]) {
          scrollTo(viewport, top);
          await renderFrame();
          expectRows(viewport, { first: itemCount - 10, count: 10, top });
        }

        scrollTo(viewport, 0);
        await renderFrame();
        expectRows(viewport, { first: 0, count: 10, top: 0 });
      });
    },
  );

  test("preserves native pixel positions and exact viewport boundaries for a short list", async () => {
    const { window, viewport, getMount } = createList({
      itemCount: 121,
      itemHeight: 40.375,
      viewportHeight: 121,
    });

    await withAlpine(window, build, async ({ renderFrame }) => {
      expect(getMount().style.height).toBe("4885.375px");
      scrollTo(viewport, 80.875);
      await renderFrame();
      expectRows(viewport, { first: 2, count: 3, top: 80.75, height: 40.375 });

      scrollTo(viewport, 81.125);
      await renderFrame();
      expectRows(viewport, { first: 2, count: 4, top: 80.75, height: 40.375 });
    });
  });

  test("recomputes the bottom window on resize and reuses rows still in view", async () => {
    const { window, viewport } = createList({
      itemCount: 1_000_000,
      browserLimit: 12_000_000,
      overscan: 2,
    });
    let notifyResize;
    window.ResizeObserver = class {
      constructor(callback) {
        this.callback = callback;
      }
      observe(element) {
        if (element === viewport) notifyResize = this.callback;
      }
      disconnect() {
        notifyResize = undefined;
      }
    };

    await withAlpine(window, build, async ({ renderFrame }) => {
      const bottom = viewport.scrollHeight - viewport.clientHeight;
      scrollTo(viewport, bottom);
      await renderFrame();
      expectRows(viewport, { first: 999_988, count: 12, top: bottom - 108 });
      const lastRow = viewport.querySelector('[data-index="999999"]');

      viewport.style.height = "1080px";
      const resizedBottom = viewport.scrollHeight - viewport.clientHeight;
      viewport.scrollTop = resizedBottom;
      expect(notifyResize).toEqual(expect.any(Function));
      notifyResize();
      await renderFrame();

      expectRows(viewport, {
        first: 999_978,
        count: 22,
        top: resizedBottom - 108,
      });
      expect(viewport.querySelector('[data-index="999999"]')).toBe(lastRow);
    });
  });

  test("updates the spacer and row window as a large list shrinks and grows", async () => {
    const { window, viewport, getMount } = createList({ itemCount: 1_000_000 });

    await withAlpine(window, build, async ({ Alpine, renderFrame }) => {
      scrollTo(viewport, viewport.scrollHeight - viewport.clientHeight);
      await renderFrame();
      expectRows(viewport, { first: 999_990, count: 10, top: 15_999_460 });

      const data = Alpine.$data(viewport);
      viewport.scrollTop = 0;
      data.count = 6;
      await renderFrame();
      expect(getMount().style.height).toBe("324px");
      expectRows(viewport, { first: 0, count: 6, top: 0 });

      data.count = 0;
      await renderFrame();
      expect(getMount().style.height).toBe("0px");
      expectRows(viewport, { first: 0, count: 0, top: 0 });

      data.count = 1_000_000;
      await renderFrame();
      expect(getMount().style.height).toBe("16000000px");
      expectRows(viewport, { first: 0, count: 10, top: 0 });
    });
  });
});

function createList({
  itemCount,
  itemHeight = 54,
  viewportHeight = 540,
  browserLimit = Infinity,
  overscan = 0,
}) {
  const window = new Window({ url: "http://localhost" });
  window.document.body.innerHTML = `
    <div x-data="{ count: ${itemCount} }">
      <div id="viewport" style="height: ${viewportHeight}px" x-virtual-list="{
        items: new Array(count), itemHeight: ${itemHeight}, overscan: ${overscan}
      }">
        <template><div x-bind:data-index="index"></div></template>
      </div>
    </div>
  `;
  const viewport = window.document.getElementById("viewport");
  const getMount = () => viewport.querySelector("[data-virtual-list-mount]");

  // Happy DOM does not lay out elements. Model the browser's rounded scroll
  // dimensions and cap the height independently of the requested spacer.
  Object.defineProperties(viewport, {
    clientHeight: { get: () => Number.parseFloat(viewport.style.height) },
    scrollHeight: {
      get() {
        const height = Math.round(Number.parseFloat(getMount().style.height));
        return Math.max(viewport.clientHeight, Math.min(height, browserLimit));
      },
    },
  });
  return { window, viewport, getMount };
}

function scrollTo(viewport, top) {
  viewport.scrollTop = top;
  viewport.dispatchEvent(
    new viewport.ownerDocument.defaultView.Event("scroll"),
  );
}

function expectRows(viewport, { first, count, top, height = 54 }) {
  const rows = [...viewport.querySelectorAll("[data-virtual-list-item]")]
    .map((row) => ({
      index: Number(row.dataset.index),
      height: row.style.height,
      transform: row.style.transform,
    }))
    .sort((a, b) => a.index - b.index);
  const expected = Array.from({ length: count }, (_, offset) => ({
    index: first + offset,
    height: `${height}px`,
    transform: `translateY(${top + offset * height}px)`,
  }));
  expect(rows).toEqual(expected);
}

async function withAlpine(window, build, run) {
  const frames = new Map();
  let frameId = 0;
  const previousGlobals = {
    window: globalThis.window,
    document: globalThis.document,
    CustomEvent: globalThis.CustomEvent,
    Element: globalThis.Element,
    Event: globalThis.Event,
    HTMLElement: globalThis.HTMLElement,
    KeyboardEvent: globalThis.KeyboardEvent,
    MouseEvent: globalThis.MouseEvent,
    MutationObserver: globalThis.MutationObserver,
    Node: globalThis.Node,
    ResizeObserver: globalThis.ResizeObserver,
    ShadowRoot: globalThis.ShadowRoot,
    getComputedStyle: globalThis.getComputedStyle,
    navigator: globalThis.navigator,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
  };

  try {
    globalThis.window = window;
    globalThis.document = window.document;
    globalThis.CustomEvent = window.CustomEvent;
    globalThis.Element = window.Element;
    globalThis.Event = window.Event;
    globalThis.HTMLElement = window.HTMLElement;
    globalThis.KeyboardEvent = window.KeyboardEvent;
    globalThis.MouseEvent = window.MouseEvent;
    globalThis.MutationObserver = window.MutationObserver;
    globalThis.Node = window.Node;
    globalThis.ResizeObserver = window.ResizeObserver;
    globalThis.ShadowRoot = window.ShadowRoot;
    globalThis.getComputedStyle = window.getComputedStyle.bind(window);
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: window.navigator,
      writable: true,
    });
    globalThis.requestAnimationFrame = (callback) => {
      frames.set(++frameId, callback);
      return frameId;
    };
    globalThis.cancelAnimationFrame = (id) => frames.delete(id);

    await jest.isolateModulesAsync(async () => {
      const alpineModule = await import("alpinejs");
      const Alpine =
        alpineModule.default?.default ??
        alpineModule.default ??
        alpineModule.Alpine;
      if (build === "module") {
        window.Alpine = Alpine;
        await import("../src/index.js");
      } else {
        await import("../dist/cdn.js");
        window.Alpine = Alpine;
      }
      Alpine.start();

      const renderFrame = async () => {
        await Alpine.nextTick();
        for (const [id, callback] of [...frames]) {
          if (frames.delete(id)) callback(0);
        }
        await Alpine.nextTick();
      };

      try {
        await renderFrame();
        await run({ Alpine, renderFrame });
      } finally {
        Alpine.destroyTree?.(window.document.body);
      }
    });
  } finally {
    window.close();

    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete globalThis[key];
      } else {
        globalThis[key] = value;
      }
    }
  }
}
