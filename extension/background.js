// EOE log 발췌: the toolbar popup does the work; this worker adds the right-click entry
// and hands text over to the full formatter when asked.
importScripts('read-selection.js');
const FORMATTER_URL = 'https://end-of-eden.github.io/log-formatter/';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'eoe-open-popup', title: 'EOE log로 발췌하기', contexts: ['selection'] });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== 'eoe-open-popup' || !tab?.id) return;
  try {
    await chrome.action.openPopup();
  } catch {
    // Older Chrome cannot open the popup from here; fall back to the full formatter.
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readSelection });
    if (result?.result) openFormatter(result.result);
  }
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type === 'open-formatter') {
    openFormatter(message).then(() => reply({ ok: true }));
    return true;
  }
});

async function openFormatter({ text = '', html = '' }) {
  await chrome.storage.local.set({ eoeImport: { text, html, at: Date.now() } });
  const [existing] = await chrome.tabs.query({ url: FORMATTER_URL + '*' });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: FORMATTER_URL });
  }
}
