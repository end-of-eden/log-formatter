// EOE log 발췌: send the current selection on any page to the EOE log formatter.
const FORMATTER_URL = 'https://end-of-eden.github.io/log-formatter/';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'eoe-send-selection',
    title: 'EOE log로 발췌하기',
    contexts: ['selection']
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'eoe-send-selection' && tab?.id) sendSelection(tab);
});
chrome.action.onClicked.addListener(tab => sendSelection(tab));
chrome.commands.onCommand.addListener(async command => {
  if (command !== 'send-selection') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) sendSelection(tab);
});

// Runs inside the page: the selection as text, plus HTML that keeps colours and bold.
function readSelection() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const root = range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
    ? range.commonAncestorContainer
    : range.commonAncestorContainer.parentElement;
  const fragment = range.cloneContents();
  // cloneContents() copies the selected elements in document order; pair them with the live
  // ones to copy over the colour and weight the site sets through its stylesheets.
  const live = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (range.intersectsNode(node)) live.push(node);
  }
  const copies = [...fragment.querySelectorAll('*')];
  const baseColor = getComputedStyle(root).color;
  if (live.length === copies.length) {
    copies.forEach((copy, index) => {
      const style = getComputedStyle(live[index]);
      if (style.display === 'none' || style.visibility === 'hidden') { copy.remove(); return; }
      if (style.color !== baseColor) copy.style.color = style.color;
      if (parseInt(style.fontWeight, 10) >= 600) copy.style.fontWeight = style.fontWeight;
      if (style.display === 'block' || style.display === 'flex' || style.display === 'grid') {
        if (!/^(P|DIV|H[1-6]|LI|BLOCKQUOTE)$/.test(copy.tagName)) copy.setAttribute('data-eoe-block', '');
      }
    });
  }
  const box = document.createElement('div');
  box.appendChild(fragment);
  // Block-level spans/sections become paragraphs so line breaks survive the formatter's cleanup.
  box.querySelectorAll('[data-eoe-block]').forEach(element => {
    const paragraph = document.createElement('div');
    paragraph.append(...element.childNodes);
    if (element.style.color) paragraph.style.color = element.style.color;
    if (element.style.fontWeight) paragraph.style.fontWeight = element.style.fontWeight;
    element.replaceWith(paragraph);
  });
  return { text: selection.toString(), html: box.innerHTML };
}

async function sendSelection(tab) {
  let picked = null;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: false },
      func: readSelection
    });
    picked = result?.result;
  } catch (error) {
    console.warn('EOE log: could not read the selection', error);
  }
  if (!picked?.text?.trim()) {
    chrome.action.setBadgeBackgroundColor({ color: '#c0392b', tabId: tab.id });
    chrome.action.setBadgeText({ text: '!', tabId: tab.id });
    chrome.action.setTitle({ title: '먼저 보낼 부분을 드래그해서 선택하세요.', tabId: tab.id });
    setTimeout(() => chrome.action.setBadgeText({ text: '', tabId: tab.id }), 2500);
    return;
  }
  await chrome.storage.local.set({ eoeImport: { ...picked, at: Date.now() } });
  const [existing] = await chrome.tabs.query({ url: FORMATTER_URL + '*' });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: FORMATTER_URL });
  }
}
