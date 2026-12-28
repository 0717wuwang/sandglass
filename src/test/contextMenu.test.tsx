import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import WritingArea from '../components/WritingArea';
import { installDesktopContextMenu } from '../platform/contextMenu';

const right = { button: 2, clientX: 20, clientY: 10 };
let stop: (() => void) | undefined;

function desktop() {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  stop = installDesktopContextMenu();
}

afterEach(() => {
  stop?.();
  vi.unstubAllGlobals();
  document.getSelection()?.removeAllRanges();
  cleanup();
});

it('浏览器预览保留默认右键菜单', () => {
  stop = installDesktopContextMenu();
  expect(fireEvent.contextMenu(document.body, right)).toBe(true);
});

it('桌面空白、普通卡片和按钮不弹出 WebView 菜单，包括 Mac 的 Control 点按', () => {
  desktop();
  render(<article><span>项目名称</span><button>更多</button></article>);
  expect(fireEvent.contextMenu(document.body, right)).toBe(false);
  expect(fireEvent.contextMenu(screen.getByText('项目名称'), right)).toBe(false);
  expect(fireEvent.contextMenu(screen.getByRole('button'), { button: 0, ctrlKey: true })).toBe(false);
});

it('只保留按下时点中的选区，排除 WebKit 在右键后自动选中的词', () => {
  desktop();
  render(<p>项目名称和进度</p>);
  const text = screen.getByText('项目名称和进度');
  fireEvent.mouseDown(text, right);
  const range = document.createRange();
  range.selectNodeContents(text);
  // jsdom 不做文字布局。
  Object.assign(range, { getClientRects: () => [new DOMRect(10, 0, 50, 20)] });
  document.getSelection()!.addRange(range);
  expect(fireEvent.contextMenu(text, right)).toBe(false);

  fireEvent.mouseDown(text, right);
  expect(fireEvent.contextMenu(text, right)).toBe(true);
  const outside = { ...right, clientX: 90 };
  fireEvent.mouseDown(text, outside);
  expect(fireEvent.contextMenu(text, outside)).toBe(false);
});

it('保留编辑、CodeMirror、链接和媒体的原生操作', () => {
  desktop();
  const { container } = render(<>
    <input/><textarea/><select/>
    <div contentEditable="plaintext-only" suppressContentEditableWarning><span>可编辑</span></div>
    <WritingArea label="正文" value="**标题**" onChange={() => {}} source={false} />
    <a href="https://example.com"><span>资料</span></a><img alt="预览"/><video/>
  </>);
  for (const selector of ['input', 'textarea', 'select', '[contenteditable] span', '.cm-scroller', '.cm-line strong', 'a span', 'img', 'video']) {
    expect(fireEvent.contextMenu(container.querySelector(selector)!, right), selector).toBe(true);
  }
});

it('保留键盘菜单，组件的自定义菜单先处理事件', () => {
  desktop();
  let opened = false;
  render(<button onContextMenu={event => {
    opened = !event.defaultPrevented;
    event.preventDefault();
  }}>自定义</button>);
  expect(fireEvent.contextMenu(document.body, { button: -1 })).toBe(true);
  expect(fireEvent.contextMenu(document.body, { button: 0 })).toBe(true);
  expect(fireEvent.contextMenu(screen.getByRole('button'), right)).toBe(false);
  expect(opened).toBe(true);
});
