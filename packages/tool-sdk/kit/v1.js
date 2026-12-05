(() => {
  "use strict";

  const protocol = "thirdeye-tool/v1";
  const parentWindow = window.parent;
  const listeners = new Map();
  const callbacks = new Map();
  const pending = new Map();
  const parentOrigin = document.referrer ? new URL(document.referrer).origin : "*";
  let channel;
  let environment;
  let count = 0;
  let lastHeight;
  let resolveReady, rejectReady;

  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  ready.catch(() => {});

  function post(type, value) {
    if (parentWindow !== window) parentWindow.postMessage({ protocol, type, channel, ...value }, parentOrigin);
  }

  function dispatch(event, data) {
    for (const listener of [...(listeners.get(event) ?? [])]) {
      try { listener(data); } catch (error) { console.error(error); }
    }
  }

  function measure() {
    if (!environment?.compact || !document.body) return;
    const height = Math.ceil(document.body.getBoundingClientRect().height);
    if (height === lastHeight) return;
    lastHeight = height;
    post("height", { height });
  }

  function apply(next) {
    environment = Object.freeze(next);
    const root = document.documentElement;
    root.dataset.theme = next.theme;
    root.toggleAttribute("data-compact", next.compact);
    root.toggleAttribute("data-cramped", !!next.cramped);
    root.style.setProperty("--ui", String(next.size / 100));
    if (/^\/wall\/[a-z0-9-]+\.webp$/.test(next.wallpaper)) root.style.setProperty("--wall", `url("${next.wallpaper}")`);
    else root.style.removeProperty("--wall");
    root.lang = next.language || "en";
    measure();
    dispatch("environment", environment);
  }

  const hello = setInterval(() => post("hello"), 400);
  const readyTimeout = setTimeout(() => {
    clearInterval(hello);
    rejectReady(new Error("Could not connect to 3rdEye. Reopen the tool and try again."));
  }, 12000);
  post("hello");

  window.addEventListener("message", ({ source, origin, data }) => {
    if (source !== parentWindow || (parentOrigin !== "*" && origin !== parentOrigin) || data?.protocol !== protocol) return;
    if (data.type === "init" && !channel && typeof data.channel === "string") {
      channel = data.channel;
      clearInterval(hello);
      clearTimeout(readyTimeout);
      apply(data.environment);
      resolveReady(environment);
      post("connected");
      return;
    }
    if (!channel || data.channel !== channel) return;
    if (data.type === "environment") apply(data.environment);
    if (data.type === "event") dispatch(data.event, data.data);
    if (data.type === "undo") {
      const callback = callbacks.get(data.id);
      callbacks.delete(data.id);
      callback?.();
    }
    if (data.type === "reply") {
      const job = pending.get(data.id);
      if (!job) return;
      pending.delete(data.id);
      clearTimeout(job.timeout);
      if (typeof data.error === "string") job.reject(new Error(data.error));
      else job.resolve(data.result);
    }
  });

  async function request(method, params) {
    await ready;
    if (pending.size >= 24) throw new Error("Too many requests at once. Wait a moment and try again.");
    return new Promise((resolve, reject) => {
      const id = ++count;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error("3rdEye took too long to answer. Try again."));
      }, 125000);
      pending.set(id, { resolve, reject, timeout });
      try { post("request", { id, method, params }); }
      catch (error) {
        pending.delete(id);
        clearTimeout(timeout);
        reject(error);
      }
    });
  }

  function group(namespace, ...names) {
    return Object.fromEntries(names.map((name) => [name, (...args) => request(`${namespace}.${name}`, args)]));
  }

  const te = {
    ready,
    get environment() { return environment; },
    /** What 3rdEye's address asks this page to show, like { open: "…" }. Changes come with the "environment" event. */
    get query() { return environment?.query ?? {}; },
    get compact() { return environment?.compact ?? new URLSearchParams(location.search).get("compact") === "1"; },
    call: (method, params) => request("call", { method, params }),
    on(event, listener) {
      const group = listeners.get(event) ?? new Set();
      listeners.set(event, group);
      group.add(listener);
      return () => {
        group.delete(listener);
        if (!group.size) listeners.delete(event);
      };
    },
    todos: group("todos", "list", "add", "update"),
    apps: group("apps", "list", "find", "use", "connect"),
    memory: group("memory", "search", "read", "write", "append"),
    captures: group("captures", "list", "add"),
    ai: group("ai", "ask"),
    storage: group("storage", "get", "set", "delete", "list"),
    chat: group("chat", "open"),
    settings: group("settings", "get", "set"),
    files: group("files", "pick", "upload", "url"),
    open: (href) => request("open", [href]),
    confirm: (input) => request("confirm", [input]),
    icon: (name) => request("icon", [name]),
    /** → { name, color, src }. src is null when we have no logo: draw the first letter on the colour. */
    logo: (name) => request("logo", [name]),
    status: (text) => request("status", [text]),
    badge: (count) => request("badge", [count]),
    problem: (text, options) => request("problem", [text, options]),
    setupDone: () => request("setupDone", []),
    visible(items) {
      void ready.then(() => post("visible", { items })).catch(() => {});
    },
    toast(text, { undo } = {}) {
      const id = typeof undo === "function" ? ++count : undefined;
      if (id !== undefined) {
        callbacks.set(id, undo);
        setTimeout(() => callbacks.delete(id), 30000);
      }
      return request("toast", [text, id]);
    },
  };

  Object.defineProperty(window, "te", { value: Object.freeze(te) });
  document.addEventListener("focusin", () => post("focus"), { passive: true });
  document.addEventListener("keydown", (event) => {
    const key = event.key.toLowerCase();
    if (key !== "escape" && !(event.ctrlKey || event.metaKey || event.altKey)) return;
    if (event.defaultPrevented || event.isComposing) return;
    post("key", { key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey, altKey: event.altKey });
  });
  const observe = () => {
    new ResizeObserver(measure).observe(document.body);
    measure();
  };
  if (document.body) observe();
  else document.addEventListener("DOMContentLoaded", observe, { once: true });
})();
