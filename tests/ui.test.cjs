const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");
const context = vm.createContext({
  window: {},
  document: { querySelector: () => ({ addEventListener() {} }) },
});
const script = (file) =>
  vm.runInContext(fs.readFileSync("ui/" + file, "utf8"), context);
script("navigation.js");
test("log search retains the original matching lines", () => {
  assert.equal(
    context.matchingLines("EFI\nPanic 1\nBOOT\npanic 2", "panic"),
    "Panic 1\npanic 2",
  );
});
Object.assign(context, { atob, btoa });
script("inspection.js");
test("SIP little-endian data and unsigned scan policy round trip", () => {
  for (const value of [0, 0x803, 0x80000000, 0xffffffff])
    for (const type of ["Dec", "Hex", "Base64"])
      assert.equal(
        context.decodeMask(context.encodeMask(value, type), type),
        value,
      );
  assert.equal(context.encodeMask(0x803, "Base64"), "AwgAAA==");
  for (const raw of ["-1", "3.4", "4294967296", ""])
    assert.throws(() => context.decodeMask(raw, "Dec"));
});
test("XML text deltas preserve Unicode and incomplete XML", () => {
  for (const [before, after] of [
    ["🍎 x", "🍏 x"],
    ["<", "<🍎"],
    ["🍎a", "a"],
    ["a🍎", "a"],
    ["<dict/>", "<d"],
  ]) {
    const { offset, old, next } = context.textChange(before, after);
    assert.equal(before.slice(offset, offset + old.length), old);
    assert.equal(
      before.slice(0, offset) + next + before.slice(offset + old.length),
      after,
    );
    assert.doesNotThrow(() => encodeURIComponent(old + next));
  }
});

test("the initial page and language fallback use English, Italian remains selectable", () => {
  const html = fs.readFileSync("ui/index.html", "utf8");
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<select id="language"[^>]*>\s*<option value="en">/);
  const nodes = new Map();
  const document = {
    documentElement: {},
    querySelector(selector) {
      if (!nodes.has(selector))
        nodes.set(selector, {
          setAttribute(k, v) {
            this[k] = v;
          },
        });
      return nodes.get(selector);
    },
  };
  const ctx = vm.createContext({ document });
  for (const file of ["messages.js", "language.js"]) {
    vm.runInContext(fs.readFileSync("ui/" + file, "utf8"), ctx);
  }
  assert.equal(ctx.t("Panoramica"), "Overview");
  for (const [value, lang, label] of [
    ["it", "it", "Apri cartella EFI"],
    ["en", "en", "Open EFI folder"],
    [null, "en", "Open EFI folder"],
    ["unknown", "en", "Open EFI folder"],
  ]) {
    ctx.languageUI(value);
    assert.equal(document.documentElement.lang, lang);
    assert.equal(document.querySelector("#language").value, lang);
    assert.equal(document.querySelector("#open-label").textContent, label);
  }
});

test("Darwin readiness checks inclusive lower and upper limits at N.0.0", () => {
  context.t = (s) => s;
  for (const [min, max, issue] of [
    ["", "", ""],
    ["25", "25.0.0", ""],
    ["24.1.2", "25.0.1", ""],
    ["25.0.1", "", "MinKernel 25.0.1"],
    ["26", "", "MinKernel 26"],
    ["", "24.99.99", "MaxKernel 24.99.99"],
    ["bad", "", "MinKernel bad · Versione non valida"],
  ])
    assert.equal(context.excludedKernelBound(min, max, 25), issue);
});

test("RestrictEvents readiness checks the eligible entry and its exact installed path", () => {
  script("tools.js");
  const older = { path: "RestrictEvents.kext", limit: "MaxKernel 24" };
  const eligible = { path: "Other\\RestrictEvents.kext", limit: "" };
  const bundle = { path: "other/restrictevents.kext", valid: true };
  const status = context.restrictEventsStatus;
  assert.equal(status([older, eligible], [bundle], true), "Attivo");
  assert.equal(status([older, eligible], [older], true), "File assente");
  assert.equal(
    status([eligible], [{ ...bundle, valid: false }], true),
    "Bundle incompleto",
  );
  assert.equal(
    status([older], [bundle], true),
    "Fuori intervallo per la destinazione",
  );
  assert.equal(status([eligible], [bundle], false), "Non disponibile");
  assert.equal(status([], [bundle], true), "Disattivato");
});

test("component status and search combine without reordering rows", () => {
  const st = { page: "files", w: {}, componentFilter: "missing" };
  const rows = [
    ["enabled", "First.kext"],
    ["missing", "Other.kext"],
    ["missing", "Audio.kext"],
  ].map(([status, textContent]) => ({
    dataset: { status },
    querySelector: () => ({ textContent }),
  }));
  const search = { value: " AUDio " },
    empty = {};
  const ctx = vm.createContext({
    document: {
      querySelector: () => ({ addEventListener() {} }),
      querySelectorAll: () => rows,
    },
    window: {},
    st,
    $: (s) => (s === "#find" ? search : empty),
  });
  vm.runInContext(fs.readFileSync("ui/navigation.js", "utf8"), ctx);
  ctx.filterView();
  assert.deepEqual(
    rows.map((r) => r.hidden),
    [true, true, false],
  );
  assert.equal(empty.hidden, true);
  st.componentFilter = "unregistered";
  ctx.filterView();
  assert.equal(empty.hidden, false);
  st.componentFilter = "all";
  search.value = "";
  ctx.filterView();
  assert.deepEqual(
    rows.map((r) => r.hidden),
    [false, false, false],
  );
});
