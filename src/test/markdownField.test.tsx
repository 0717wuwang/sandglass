import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, it, vi } from 'vitest';
import { MarkdownText } from '../components/MarkdownText';
import { MarkdownField } from '../components/MarkdownField';

afterEach(cleanup);
const editor = async () => EditorView.findFromDOM(await screen.findByRole('textbox', { name: '阶段结论' }))!;

it('直接排版 Markdown，切换原文、恢复排版、切换外部记录都不会改写原文', async () => {
  const raw = '## 下周\n\n- **验收**\n- [x] 归档\n\n[资料](https://example.com)\n![图](https://example.com/a.png)\n<script>1</script>';
  const onChange = vi.fn();
  const show = (value: string) => <MarkdownField label="阶段结论" value={value} onChange={onChange}/>;
  const { rerender } = render(show(raw));
  const v = await editor();
  expect(v.contentDOM.querySelector('strong')).toHaveTextContent('验收');
  expect(v.contentDOM).toHaveTextContent('下周');
  expect(v.contentDOM).not.toHaveTextContent('**');
  expect(v.contentDOM.querySelector('script,img[src],a')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '显示 Markdown 原文' }));
  expect(v.contentDOM).toHaveTextContent('**验收**');
  fireEvent.click(screen.getByRole('button', { name: '恢复即时排版' }));
  expect(v.state.doc.toString()).toBe(raw);
  rerender(show('  纯文本\n\nD:\\资料\\a_b.txt  '));
  expect(v.state.doc.toString()).toBe('  纯文本\n\nD:\\资料\\a_b.txt  ');
  expect(onChange).not.toHaveBeenCalled();
});

it('编辑中同步原始 Markdown，外部更新后撤销不会带回上一份文本', async () => {
  const onChange = vi.fn();
  const { rerender } = render(<MarkdownField label="阶段结论" value="" onChange={onChange} />);
  const v = await editor();
  act(() => v.dispatch({ changes: { from: 0, insert: '阶段 **结论**' } }));
  expect(onChange).toHaveBeenLastCalledWith('阶段 **结论**');
  expect(v.contentDOM.querySelector('strong')).toHaveTextContent('结论');
  rerender(<MarkdownField label="阶段结论" value="其他记录" onChange={onChange} />);
  fireEvent.keyDown(v.contentDOM, { key: 'z', ctrlKey: true });
  expect(v.state.doc.toString()).toBe('其他记录');
});

it('键盘调高后继续输入保留高度，双击恢复自动增高', async () => {
  render(<MarkdownField label="阶段结论" value="" onChange={() => {}} />);
  const v = await editor();
  const grip = screen.getByRole('separator', { name: '调整阶段结论高度' });
  fireEvent.keyDown(grip, { key: 'ArrowDown' });
  const height = grip.getAttribute('aria-valuenow');
  expect(Number(height)).toBeGreaterThan(0);
  act(() => v.dispatch({ changes: { from: 0, insert: '一行\n'.repeat(40) } }));
  expect(grip).toHaveAttribute('aria-valuenow', height);
  fireEvent.doubleClick(grip);
  expect(grip).toHaveAttribute('aria-valuetext', '自动高度');
});

it('勾选正文清单只改变这一行的 Markdown 标记', async () => {
  const onChange = vi.fn();
  render(<MarkdownField label="阶段结论" value={'- [ ] 初稿\n- [x] 定稿'} onChange={onChange} />);
  await editor();
  fireEvent.click(screen.getByRole('checkbox', { checked: false }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('- [x] 初稿\n- [x] 定稿');
});

it('回读保留普通文字前缀并排版 Markdown，图片和 HTML 不会发起请求', () => {
  const { rerender, container } = render(<MarkdownText prefix="目标 · " text="检查验收" />);
  expect(screen.getByText('目标 · 检查验收')).toBeVisible();
  rerender(<MarkdownText text={'**归档**\n![草稿](https://example.com/a.png) <img src="https://example.com/a">'}/>);
  expect(container.querySelector('strong')).toHaveTextContent('归档');
  expect(container).toHaveTextContent('草稿');
  expect(container.querySelector('img,iframe,a,script')).toBeNull();
});
