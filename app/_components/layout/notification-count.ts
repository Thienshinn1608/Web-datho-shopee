export const notificationsChangedEvent = 'thienstore:notifications-changed';
export function notifyNotificationsChanged() {
  window.dispatchEvent(new CustomEvent(notificationsChangedEvent));
  try { window.localStorage.setItem('thienstore.notifications.updated', String(Date.now()) + ':' + Math.random()); } catch { /* Refresh in the active tab does not require storage. */ }
}
