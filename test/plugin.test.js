import { jest } from "@jest/globals";
import { Window } from "happy-dom";

const flush = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

test("virtualized rows initialize in the parent Alpine component and can update it", async () => {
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

  await withAlpine(window, async () => {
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

    await flush();

    const updatedOptions = [...window.document.querySelectorAll(".option")];
    expect(updatedOptions[0].getAttribute("data-selected")).toBe("yes");
    expect(updatedOptions[1].getAttribute("data-selected")).toBe("no");
    expect(window.document.getElementById("selected").textContent).toBe(
      "Alpha",
    );
  });
});

test("scrolling a million-row list reaches the final row with a capped spacer", async () => {
  const window = new Window({ url: "http://localhost" });
  window.document.body.innerHTML = `
    <div x-data>
      <div id="viewport" x-virtual-list="{
        items: new Array(1000000), itemHeight: 54, overscan: 0
      }">
        <template><div x-bind:data-index="index"></div></template>
      </div>
    </div>
  `;
  const viewport = window.document.getElementById("viewport");
  const viewportHeight = 540;
  const browserHeightLimit = 12_000_000;
  const getMount = () => viewport.querySelector("[data-virtual-list-mount]");
  Object.defineProperties(viewport, {
    clientHeight: { value: viewportHeight },
    scrollHeight: {
      get() {
        return Math.min(
          Number.parseFloat(getMount().style.height),
          browserHeightLimit,
        );
      },
    },
  });
  const rows = () => [...viewport.querySelectorAll("[data-virtual-list-item]")];
  const scrollTo = async (top) => {
    viewport.scrollTop = top;
    viewport.dispatchEvent(new window.Event("scroll"));
    await flush();
  };

  await withAlpine(window, async () => {
    expect(rows()).toHaveLength(10);
    expect(rows()[0].dataset.index).toBe("0");
    expect(getMount().style.height).toBe("16000000px");

    const maxScrollTop = viewport.scrollHeight - viewport.clientHeight;
    await scrollTo(maxScrollTop / 2);
    expect(rows()[0].dataset.index).toBe("499995");
    expect(rows()[0].style.transform).toBe(`translateY(${maxScrollTop / 2}px)`);

    await scrollTo(maxScrollTop - 0.5);
    expect(rows()).toHaveLength(10);
    expect(rows()[0].dataset.index).toBe("999990");
    expect(rows().at(-1).dataset.index).toBe("999999");
    expect(rows().at(-1).style.height).toBe("54px");
    expect(rows().at(-1).style.transform).toBe("translateY(11999945.5px)");
  });
});

async function withAlpine(window, run) {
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
    globalThis.requestAnimationFrame =
      window.requestAnimationFrame.bind(window);
    globalThis.cancelAnimationFrame = window.cancelAnimationFrame.bind(window);

    await jest.isolateModulesAsync(async () => {
      const alpineModule = await import("alpinejs");
      const Alpine =
        alpineModule.default?.default ??
        alpineModule.default ??
        alpineModule.Alpine;
      window.Alpine = Alpine;
      await import("../src/index.js");
      Alpine.start();

      try {
        await flush();
        await run();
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
