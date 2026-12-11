// Shared by the popup and the background worker. readSelection() runs inside the page.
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
      if (style.fontStyle === 'italic') copy.style.fontStyle = 'italic';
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
    if (element.style.fontStyle) paragraph.style.fontStyle = element.style.fontStyle;
    element.replaceWith(paragraph);
  });
  return { text: selection.toString(), html: box.innerHTML };
}
