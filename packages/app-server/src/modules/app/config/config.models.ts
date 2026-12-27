export { injectPublicConfigInIndex };

function injectPublicConfigInIndex({ publicConfig, indexHtmlContent }: { publicConfig: Record<string, unknown>; indexHtmlContent: string }) {
  // Prevents the texts of the configuration from closing the script
  const json = JSON.stringify(publicConfig).replaceAll('<', '\\u003c');

  return indexHtmlContent.replace('</head>', () => `<script>window.__CONFIG__ = ${json}</script></head>`);
}
