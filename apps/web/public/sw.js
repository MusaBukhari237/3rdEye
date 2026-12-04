// Service worker: shows reminder pushes and opens the to-do when tapped.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = (event.data && event.data.json()) || {};
  } catch {
    data = { title: event.data ? event.data.text() : "" };
  }
  // Accepts a to-do itself, { todo }, or { title, body, id | todo_id | tag }.
  const todo = data.todo || data;
  const id = String(todo.todo_id || todo.id || data.tag || "");
  event.waitUntil(
    self.registration.showNotification(todo.title || "Reminder", {
      body: data.body || todo.project || "Reminder",
      tag: id || undefined,
      renotify: Boolean(id),
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      data: { url: id ? `/todos?id=${encodeURIComponent(id)}` : "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const existing = windows[0];
      if (existing) {
        try {
          await existing.focus();
          await existing.navigate(url);
          return;
        } catch {
          // not controlled by this worker: open a new window instead
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
