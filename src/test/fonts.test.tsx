import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { FontSettings } from '../components/FontSettings';
import { DEFAULT_FONT, installFontPreference, setFontPreference } from '../platform/fonts';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const root = document.documentElement;
const font = () => root.style.getPropertyValue('--font-ui');
const trigger = () => screen.getByRole('button', { name: '界面字体' });
let stop: (() => void) | undefined;

function mount() {
  vi.stubGlobal('__TAURI_INTERNALS__', {});
  stop = installFontPreference();
  render(<FontSettings Row={({ children }) => <div>{children}</div>} buttonClass="" />);
}

afterEach(() => {
  cleanup();
  stop?.();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(invoke).mockReset();
  setFontPreference(DEFAULT_FONT);
});

it('展开才读取本机字族，去重排序，按中英文搜索，输入法确认不误选', async () => {
  vi.mocked(invoke).mockResolvedValue([
    { family: 'F10', label: 'F10' }, { family: 'F2', label: 'F2' }, { family: ' f2 ', label: '重复' },
    { family: 'PingFang SC', label: '苹方' }, { family: '@纵排' }, { family: '.Hidden' },
    { family: '";color:red' }, { family: 'x\ny' }, { family: 'x'.repeat(129) },
  ]);
  mount();
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(trigger());
  await screen.findByText('苹方');
  expect(invoke).toHaveBeenCalledWith('list_system_fonts');
  const options = screen.getAllByRole('option').map(el => el.textContent);
  expect(options).toHaveLength(4);
  expect(options.indexOf('F2')).toBeLessThan(options.indexOf('F10'));
  const input = screen.getByRole('combobox', { name: '搜索本机字体' });
  fireEvent.change(input, { target: { value: '苹' } });
  expect(screen.getByRole('option')).toHaveTextContent('苹方');
  fireEvent.change(input, { target: { value: 'pingFang' } });
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(font()).toBe('');
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(font()).toBe('"PingFang SC", var(--font-sans)');
  expect(trigger()).toHaveFocus();
  expect(invoke).toHaveBeenCalledOnce();
  expect(screen.getByLabelText('字体预览')).toHaveTextContent(/笔记.*Focus.*25/);
});

it('启动恢复本机偏好，四档字号即时切换，同步其他窗口的选择并一键恢复', () => {
  const key = 'sandglass.uiFont';
  localStorage.setItem(key, JSON.stringify({ family: 'Segoe UI', size: 'larger' }));
  mount();
  expect(font()).toContain('"Segoe UI"');
  expect(root.dataset.uiSize).toBe('larger');
  const group = within(screen.getByRole('group', { name: '字号' }));
  for (const [label, size] of [['小', 'small'], ['标准', undefined], ['较大', 'larger'], ['大', 'large']]) {
    fireEvent.click(group.getByRole('button', { name: label }));
    expect(root.dataset.uiSize).toBe(size);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ family: 'Segoe UI', size: size ?? 'standard' });
  }
  expect(localStorage.length).toBe(1);
  localStorage.setItem(key, JSON.stringify({ family: 'SimSun', size: 'small' }));
  act(() => { window.dispatchEvent(new StorageEvent('storage', { key })); });
  expect(trigger()).toHaveTextContent('SimSun');
  expect(root.dataset.uiSize).toBe('small');
  fireEvent.click(screen.getByRole('button', { name: '恢复默认字体' }));
  expect(root.dataset.uiSize).toBeUndefined();
  expect(font()).toBe('');
  expect(localStorage.getItem(key)).toBeNull();
  expect(trigger()).toHaveTextContent('系统默认');
});

it('字号设置覆盖任务、笔记与操作文字，保留主题标题、品牌、代码和等宽数字', () => {
  localStorage.setItem('sandglass.uiFont', JSON.stringify({ family: 'SimSun', size: 'standard' }));
  mount();
  render(<>
    <style>{readFileSync('src/styles/fonts.css', 'utf8')}</style>
    <span className="text-[12.5px]">任务</span>
    <textarea aria-label="笔记正文" className="font-mono text-[13px]" />
    <div className="sg-prose text-sm">阅读</div>
    <button className="text-xs">操作</button>
    <span className="sg-kicker text-[13px]">主题</span>
    <span data-orb-anchor>品牌</span>
    <pre className="font-mono text-[12.5px]">代码</pre>
    <span className="font-mono-num text-xs">25:00</span>
    <span className="sg-label">看板列<span className="font-mono-num">17</span></span>
  </>);
  fireEvent.click(screen.getByRole('button', { name: '大' }));
  expect(getComputedStyle(document.body).fontFamily).toBe('var(--font-ui)');
  expect(getComputedStyle(screen.getByLabelText('笔记正文')).fontFamily).toBe('var(--font-ui)');
  expect(getComputedStyle(screen.getByText('品牌')).fontFamily).toBe('var(--font-sans)');
  // jsdom 不计算自定义属性的继承与算式，分别核对根节点步长、字号基数和豁免项。
  expect(getComputedStyle(root).getPropertyValue('--ui-step')).toBe('2px');
  expect(getComputedStyle(screen.getByText('看板列')).getPropertyValue('--ui-base')).toBe('11px');
  const body = [screen.getByText('任务'), screen.getByLabelText('笔记正文'), screen.getByText('阅读'), screen.getByText('操作')];
  expect(body.map(el => getComputedStyle(el).getPropertyValue('--ui-base'))).toEqual(['12.5px', '13px', '14px', '12px']);
  for (const el of body) expect(getComputedStyle(el).fontSize).toContain('var(--ui-step)');
  for (const text of ['主题', '品牌', '代码', '25:00']) {
    expect(getComputedStyle(screen.getByText(text)).getPropertyValue('--ui-step')).toBe('0px');
  }
});

it('缺少原字体或无法枚举时仍可选择系统默认，关闭后再打开可重试', async () => {
  localStorage.setItem('sandglass.uiFont', JSON.stringify({ family: '已卸载', size: 'large' }));
  vi.mocked(invoke).mockResolvedValueOnce([{ family: 'Arial' }]).mockRejectedValueOnce(new Error('denied'));
  mount();
  fireEvent.click(trigger());
  await screen.findByText(/原字体已不可用/);
  expect(trigger()).toHaveTextContent('系统默认');
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
  fireEvent.click(trigger());
  await screen.findByText('暂时无法读取本机字体');
  fireEvent.click(screen.getByRole('option', { name: '系统默认' }));
  expect(font()).toBe('');
  expect(root.dataset.uiSize).toBe('large');
});

it('忽略异常本机数据，存储失败时字号仍能在当前窗口使用', () => {
  localStorage.setItem('sandglass.uiFont', JSON.stringify({ family: 'bad";--font-sans:red', size: '100px' }));
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  mount();
  expect(font()).toBe('');
  expect(root.dataset.uiSize).toBeUndefined();
  fireEvent.click(screen.getByRole('button', { name: '大' }));
  expect(root.dataset.uiSize).toBe('large');
});
