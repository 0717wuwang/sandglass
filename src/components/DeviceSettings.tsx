import { useEffect } from 'react';
import { useToday } from '../hooks/useToday';
import { ExternalLink, Pause, Play, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { isTauriRuntime } from '../data/repository';
import { checkKeymapPermission, clearDevice, hasInput, inputHint, macCounts, macInputPermissionHint, setDevice, systemCounts, useDevice, type DevicePrefs } from '../platform/screenTime';
import { useSandglassStore } from '../store/useSandglassStore';
import { Row, Toggle } from './SettingsControls';

export function DeviceSettings() {
  const { prefs, busy, verifying, notice, error, nativeError, keymapGranted, keymapCheckedOn } = useDevice();
  const today = useToday();
  const desktop = isTauriRuntime();
  const counts = systemCounts();
  const mac = macCounts();
  const inputs = hasInput(prefs);
  useEffect(() => {
    if (prefs.enabled && prefs.keymap && mac) void checkKeymapPermission(false, false);
  }, [prefs.enabled, prefs.keymap, mac]);
  function choice(key: keyof DevicePrefs, label: string, hint?: string, disabled = false) {
    return <Row label={label} hint={hint}>
      <Toggle checked={prefs[key]} label={label} disabled={busy || disabled} onChange={v => void setDevice({ [key]: v })} />
    </Row>;
  }
  async function clear() {
    const store = useSandglassStore.getState();
    if (!await store.requestConfirm({
      title: '清空本机屏幕与键鼠统计？', danger: true, confirmLabel: '清空统计',
      message: '删除所有日期的前台应用用时和键鼠统计，包括键位热力图、常用快捷键与旧版记录。保留记录设置、项目和专注记录。此操作无法撤销。',
    })) return;
    try {
      await clearDevice();
      store.showToast('已清空本机统计');
    } catch { store.showToast('部分统计未清除，请检查本机存储权限'); }
  }
  return <>
    {choice('enabled', '开启本机统计', '首次仅统计前台用时。关闭后停止记录并隐藏摘要，保留历史。')}
    {prefs.enabled && <div className="mb-2 border-l-2 border-[var(--hairline)] pl-4">
      {choice('screen', '屏幕时间和应用', desktop ? '每 5 秒查看一次前台应用名。闲置满 5 分钟、锁屏或睡眠时跳过。' : '仅桌面客户端能读取前台应用', !desktop)}
      <div className="mt-2 rounded-[var(--radius-md)] bg-[var(--bg-elevated)] px-3 py-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <ShieldCheck size={14} />{counts ? '全电脑键鼠统计' : '键鼠统计暂不可用'}
        </div>
        {counts && <p role="status" className="mt-1 text-xs leading-5">
          {verifying ? (mac ? '请在 macOS 系统窗口完成验证…' : '请在 Windows 窗口中确认…') : inputs
            ? mac ? '已允许本机统计。关闭全部键鼠项或总开关后，下次启用需重新确认。'
              : '已允许本机统计。键盘总量、键位热力图与鼠标分开确认，关闭对应类别后再次开启需重新确认。'
            : mac ? '首次开启任一项需通过 Mac 系统验证。'
              : '键盘总量、键位热力图与鼠标分开确认。'}
        </p>}
        <p className="mt-1 text-xs leading-5 text-[var(--ink-muted)]">{inputHint(prefs.keymap)}</p>
        {notice && <p role="alert" className="mt-1 text-xs text-[var(--ink-secondary)]">{notice}</p>}
      </div>
      {counts && <>
        {choice('keys', '键盘敲击次数', mac ? '不含单独的修饰键和长按自动重复' : '按下和松开合计估算一次，长按不重复计数')}
        {choice('keymap', '键位与常用快捷键', (mac ? '需要系统「输入监控」权限。' : '') +
          '会读取其他应用中的按键，按天汇总键位和快捷键次数。无法保证排除所有密码框，输入敏感信息前请暂停统计。')}
        {mac && prefs.keymap && keymapCheckedOn === today && keymapGranted === false && <div className="mb-2 rounded-[var(--radius-md)] border border-[var(--hairline-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
          <p className="leading-5 text-[var(--ink-secondary)]">
            {macInputPermissionHint}
          </p>
          <div className="mt-2 flex flex-wrap gap-4">
            <button type="button" className="sg-link inline-flex items-center gap-1"
              onClick={() => void checkKeymapPermission(true, true)}>
              <ExternalLink size={12} />打开输入监控设置
            </button>
            <button type="button" className="sg-link inline-flex items-center gap-1"
              onClick={() => void checkKeymapPermission(false, false)}>
              <RefreshCw size={12} />重新检测
            </button>
          </div>
        </div>}
        {choice('clicks', '鼠标点击次数', mac ? '合计左键、右键、中键和额外按键' : '合计左键、右键、中键和两个侧键')}
        {choice('scroll', '滚动事件次数', mac ? '包含触控板惯性滚动，不能换算为格数或距离' : '只计纵向滚轮事件，部分触控板手势可能不计入')}
        {choice('travel', '光标行程', '约每 0.1 秒采样一次，只保留行程总量。按每英寸 96 个屏幕单位估算。')}
      </>}
      {!prefs.screen && !inputs &&
        <p className="py-1 text-xs text-[var(--ink-muted)]">还没有选择记录项目</p>}
    </div>}
    {choice('due', '首页显示到期事项', '推进态最多展示 3 条提醒。隐藏后仍保留侧栏、系统提醒和缴费记录。')}
    {choice('home', '首页显示设备摘要', '只在推进态显示，不影响专注计时', !prefs.enabled)}
    {choice('review', '复盘显示同期摘要', '按查看的日期、周或月读取，不计入评级，不写入复盘正文', !prefs.enabled)}
    <div className="flex flex-wrap gap-5 pt-3 text-xs">
      {prefs.enabled && <button className="sg-link inline-flex items-center gap-1" disabled={busy} onClick={() => void setDevice({ paused: !prefs.paused })}>
        {prefs.paused ? <Play size={13}/> : <Pause size={13}/>}{prefs.paused ? '恢复记录' : '暂停记录'}</button>}
      <button className="sg-link inline-flex items-center gap-1" disabled={busy} onClick={() => void clear()}><Trash2 size={13}/>清空本机统计</button>
    </div>
    {(nativeError || error) && <p className="pt-2 text-xs text-[var(--danger)]" role="alert">{nativeError || error}</p>}
  </>;
}
