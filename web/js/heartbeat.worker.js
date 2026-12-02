// Heartbeat to run.py every 2 s. A worker is not slowed down when the window is in the background.
setInterval(() => {
  fetch('/api/heartbeat', { method: 'POST', keepalive: true }).catch(() => {});
}, 2000);
fetch('/api/heartbeat', { method: 'POST' }).catch(() => {});
