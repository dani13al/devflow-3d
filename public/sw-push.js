// Service Worker push & notification action handlers for DevFlow 3D
self.addEventListener('push', (event) => {
  let payload = {
    title: 'DevFlow 3D',
    body: 'You have a scheduled productivity notification.',
    taskId: null,
    url: '/focus',
    category: 'reminder',
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      payload = { ...payload, ...parsed };
    } catch {
      payload.body = event.data.text() || payload.body;
    }
  }

  const actions = payload.taskId
    ? [
        { action: 'start_task', title: 'Start Task' },
        { action: 'snooze_10m', title: 'Snooze (10 min)' },
      ]
    : [];

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      data: {
        taskId: payload.taskId,
        url: payload.url || '/focus',
        title: payload.title,
      },
      actions,
      tag: payload.taskId ? `devflow-task-${payload.taskId}` : `devflow-${Date.now()}`,
      renotify: true,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const action = event.action || 'open';

  if (action === 'snooze_10m' && data.taskId) {
    event.waitUntil(
      fetch('/api/v1/notifications/snooze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          taskId: data.taskId,
          minutes: 10,
          title: data.title || 'Task Reminder',
        }),
      }).catch(() => undefined),
    );
    return;
  }

  const targetUrl =
    action === 'start_task' && data.taskId
      ? `/focus?taskId=${encodeURIComponent(data.taskId)}&autostart=1`
      : data.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          client.postMessage({
            type: 'DEVFLOW_NOTIFICATION_ACTION',
            action,
            taskId: data.taskId || null,
            url: targetUrl,
          });
          return client.focus().then((focused) => {
            if (focused && 'navigate' in focused) {
              return focused.navigate(targetUrl).catch(() => focused);
            }
            return focused;
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});
