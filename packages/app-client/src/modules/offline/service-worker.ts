export { registerServiceWorker };

// Lets the pads open without network. Only the build has it, and browsers require HTTPS or localhost.
async function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    return;
  }

  try {
    await navigator.serviceWorker.register('/sw.js');
    const { active } = await navigator.serviceWorker.ready;
    active?.postMessage({ assets: performance.getEntriesByType('resource').map(({ name }) => name).filter(name => name.includes('/assets/')) });
  } catch {}
}
