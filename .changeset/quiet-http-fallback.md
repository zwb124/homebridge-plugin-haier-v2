---
"homebridge-plugin-haier-v2": patch
---

Treat an unavailable WebSocket command channel as a normal HTTP fallback, and propagate HTTP command failures instead of reporting false success.
