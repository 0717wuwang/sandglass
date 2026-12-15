import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../App';
import '../components/Onboarding';
import { createSeedSnapshot } from '../data/seed';
import { useSandglassStore } from '../store/useSandglassStore';

vi.mock('../components/hero/HeroScene', () => ({ HeroScene: () => null }));

const initial = useSandglassStore.getState();
afterEach(() => {
  cleanup();
  useSandglassStore.setState(initial, true);
  vi.unstubAllGlobals();
});

it('引导中换主题、明暗和重复点选保留焦点与当前页面，只有前进和返回才切换步骤', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const snapshot = createSeedSnapshot();
  useSandglassStore.setState({
    ...snapshot, phase: 'ready', hydrate: async () => {},
    initTimer: async () => () => {}, persist: async () => {},
    settings: { ...snapshot.settings, onboarded: false, motif: 'sandglass', themeMode: 'light' },
  });
  render(<App />);
  const dialog = within(await screen.findByRole('dialog', { name: '欢迎使用流沙' }, { timeout: 3000 }));
  const heading = dialog.getByRole('heading', { name: '欢迎使用流沙' });
  const tide = dialog.getByRole('button', { name: /^潮汐/ });
  tide.focus();
  fireEvent.click(tide);
  expect(tide).toHaveFocus();
  expect(tide).toHaveAttribute('aria-pressed', 'true');
  expect(heading).toHaveTextContent('欢迎使用潮汐');
  expect(document.documentElement.dataset.motif).toBe('tide');
  const selected = useSandglassStore.getState().settings;
  fireEvent.click(tide);
  expect(useSandglassStore.getState().settings).toBe(selected);
  for (const [label, mode] of [['深色', 'dark'], ['浅色', 'light']]) {
    const button = dialog.getByRole('button', { name: label });
    button.focus();
    fireEvent.click(button);
    expect(button).toHaveFocus();
    expect(document.documentElement.dataset.theme).toBe(mode);
    expect(tide).toHaveAttribute('data-theme', mode);
  }
  fireEvent.click(dialog.getByRole('button', { name: '就用潮汐' }));
  expect(dialog.getByRole('heading', { name: '从哪里开始？' })).toBeInTheDocument();
  expect(heading).not.toBeInTheDocument();
  fireEvent.click(dialog.getByRole('button', { name: /换个主题/ }));
  expect(dialog.getByRole('heading', { name: '欢迎使用潮汐' })).toBeInTheDocument();
});
