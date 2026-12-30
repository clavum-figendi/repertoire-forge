// Rings after the given time (see `sleep` in services.js).
onmessage = ({ data, ports: [bell] }) => setTimeout(() => bell.postMessage(0), data);
