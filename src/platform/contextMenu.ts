import { isTauriRuntime } from '../data/repository';

// 只处理鼠标右键和 macOS 的 Control 点按，保留键盘菜单。
function isMenuClick(event: MouseEvent) {
  return event.button === 2 || (event.button === 0 && event.ctrlKey);
}

function hitsSelection({ target, clientX: x, clientY: y }: MouseEvent) {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || !(target instanceof Node)) return false;
  const range = selection.getRangeAt(0);
  return range.intersectsNode(target) && Array.from(range.getClientRects()).some(rect =>
    x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
}

export function installDesktopContextMenu() {
  if (!isTauriRuntime()) return;

  // WebKit 会在 mousedown 和 contextmenu 之间自动选中单词，只认按下时已有的选区。
  let selectedOnPress: boolean | undefined;
  const onDown = (event: MouseEvent) => {
    selectedOnPress = isMenuClick(event) ? hitsSelection(event) : undefined;
  };
  const onMenu = (event: MouseEvent) => {
    const selected = selectedOnPress;
    selectedOnPress = undefined;
    if (event.defaultPrevented || !isMenuClick(event)) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .cm-editor, a[href], img, video, audio',
    )) return;
    if (!(selected ?? hitsSelection(event))) event.preventDefault();
  };
  document.addEventListener('mousedown', onDown, true);
  document.addEventListener('contextmenu', onMenu);
  return () => {
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('contextmenu', onMenu);
  };
}
