// Runs on the EOE log formatter: hands a waiting selection to the page.
async function deliver() {
  const { eoeImport } = await chrome.storage.local.get('eoeImport');
  if (!eoeImport) return;
  await chrome.storage.local.remove('eoeImport');
  // Ignore leftovers older than ten minutes.
  if (Date.now() - (eoeImport.at || 0) > 10 * 60 * 1000) return;
  window.postMessage({ source: 'eoe-log-extension', text: eoeImport.text || '', html: eoeImport.html || '' }, location.origin);
}
deliver();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.eoeImport?.newValue) deliver();
});
