// Service Worker der IUK-Factory: zeigt Web-Push-Nachrichten zu eigenen Wünschen und öffnet beim Antippen den Wunsch.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "IUK Factory", body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "IUK Factory", {
      body: data.body || "",
      data: { url: typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/wuensche" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/wuensche", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      const same = wins.find((w) => w.url === url);
      if (same) return same.focus();
      return self.clients.openWindow(url);
    }),
  );
});
