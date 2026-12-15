import { isWindows } from '../platform/system';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, CircleAlert, Copy, LoaderCircle, Plug, RefreshCw } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useSandglassStore } from '../store/useSandglassStore';
import {
  checkAgentEnv,
  selfTestAgent,
  type AgentClientInfo,
  type AgentEnv,
  type AgentSelfTest,
} from '../platform/agentService';
import { isTauriRuntime } from '../data/repository';
import { setupFor, setupPrompt } from '../platform/agentSetup';

function CopyButton({ text, label, className }: { text: string; label: string; className: string }) {
  const [feedback, setFeedback] = useState<'copied' | 'failed' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback('copied');
    } catch {
      setFeedback('failed');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFeedback(null), 2000);
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-2">
      <button type="button" onClick={() => void copy()} className={className}>
        {feedback === 'copied' ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
        {label}
      </button>
      <span role="status" style={{ color: feedback === 'failed' ? 'var(--danger)' : 'var(--success)' }}>
        {feedback === 'copied' ? '已复制' : feedback === 'failed' ? '复制失败' : ''}
      </span>
    </div>
  );
}

function CopyLine({ label, text }: { label?: string; text: string }) {
  return (
    <div className="flex flex-col gap-1">
      {label && (
        <span className="text-[11.5px]" style={{ color: 'var(--ink-muted)' }}>
          {label}
        </span>
      )}
      <div className="flex items-start gap-2 rounded-[var(--radius-md)] px-3 py-2" style={{ background: 'var(--badge-bg)' }}>
        <code className="font-mono-num min-w-0 flex-1 whitespace-pre-wrap break-all text-[11.5px] leading-relaxed" style={{ color: 'var(--ink-primary)' }}>
          {text}
        </code>
        <CopyButton text={text} label={label ? `复制${label}` : '复制'} className="flex min-h-6 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] text-[var(--ink-muted)] hover:bg-[var(--bg-hover)] motion-safe:transition motion-safe:active:scale-95" />
      </div>
    </div>
  );
}

function RegistrationDetails({ client, entry, bridge }: { client: AgentClientInfo['id']; entry: AgentClientInfo['registrations'][number]; bridge: string }) {
  const location = entry.project ? `目录 ${entry.project}` : '用户范围';
  const section = entry.project === null ? entry.section : `projects[${JSON.stringify(entry.project)}].mcpServers`;
  const enablementPath = entry.enablementConfigPath ?? entry.configPath;
  let enablementHelp = `在 ${enablementPath} 的 ${entry.section} 中启用「${entry.name}」，将 ${entry.section === 'mcp.servers' ? 'disabled 改为 false' : 'enabled 改为 true'}`;
  if (entry.section === 'disabledMcpServers') {
    enablementHelp = `进入 ${entry.project}，在 Claude Code 的 /mcp 面板中启用「${entry.name}」`;
  } else if (client === 'gemini' && entry.enablementConfigPath) {
    enablementHelp = enablementPath === entry.configPath
      ? `在 ${enablementPath} 的 mcp.allowed 和 mcp.excluded 中检查「${entry.name}」是否获准连接`
      : `在 Gemini CLI 的 /mcp 面板中启用「${entry.name}」。停用状态保存在 ${enablementPath}`;
  }
  return (
    <div className="flex flex-col gap-1 break-words" style={{ color: 'var(--ink-muted)' }}>
      <span>「{entry.name}」 · {location} · {entry.stale ? '旧路径' : entry.enabled ? '已登记' : '已停用'}</span>
      {entry.stale && bridge && (
        <>
          <span>在 {entry.configPath} 的 {section} 中，将对应登记的桥接路径更新为下方路径</span>
          <CopyLine label="桥接文件路径" text={bridge} />
        </>
      )}
      {!entry.enabled && <span>{enablementHelp}</span>}
    </div>
  );
}

function ClientRow({ c, env }: { c: AgentClientInfo; env: AgentEnv }) {
  const global = c.registrations.some((r) => r.project === null && r.enabled && !r.stale);
  const issues = c.registrations.some((r) => r.stale || !r.enabled);
  const good = global && !issues;
  const warn = c.registered && !good;
  const [open, setOpen] = useState(warn);
  const reduceMotion = useReducedMotion();
  const status = c.setupBlocker
    ? '需要检查版本'
    : good
    ? '已登记'
    : global
      ? '部分登记需检查'
      : c.localOnly.length
        ? `仅在 ${c.localOnly.length} 个目录登记`
        : c.stale
          ? '登记指向旧位置'
          : c.registered
            ? '登记已停用'
            : c.installed
              ? '未接入'
              : '未检测到';
  const tone = good ? 'var(--success)' : warn ? 'var(--warning)' : 'var(--ink-muted)';
  const setup = c.registrations.every((r) => r.project !== null) ? setupFor(c, env) : null;
  return (
    <div className="flex flex-col gap-1.5" style={{ opacity: c.installed || c.registered ? 1 : 0.6 }}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 rounded-[var(--radius-sm)] py-1 text-left hover:bg-[var(--bg-hover)] motion-safe:transition motion-safe:active:scale-[0.99]" aria-expanded={open}>
        <ChevronRight size={12} className="shrink-0 motion-safe:transition-transform" style={{ transform: open ? 'rotate(90deg)' : undefined, color: 'var(--ink-muted)' }} />
        <span className="flex-1 font-medium" style={{ color: 'var(--ink-primary)' }}>
          {c.name}
        </span>
        <span className="flex items-center gap-1 text-[11.5px]" style={{ color: tone }}>
          {good ? <Check size={12} /> : warn ? <CircleAlert size={12} /> : null}
          {status}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            className="flex flex-col gap-2 overflow-hidden pl-5 text-[11.5px]"
            initial={reduceMotion ? false : { opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.16 }}
          >
            {c.registrations.map((entry) => (
              <RegistrationDetails key={JSON.stringify([entry.configPath, entry.project, entry.section, entry.name])} client={c.id} entry={entry} bridge={env.bridgePath} />
            ))}
            {c.setupBlocker && <span style={{ color: 'var(--warning)' }}>{c.setupBlocker}</span>}
            {global && c.id === 'workbuddy' && (
              <span style={{ color: 'var(--ink-muted)' }}>如果 WorkBuddy 尚未连接，在自定义连接器中找到 sandglass，按界面提示点「信任」。</span>
            )}
            {!c.installed && <span style={{ color: 'var(--ink-muted)' }}>打开或安装助手后，点「重新检测」。</span>}
            {c.installed && !setup && !c.commandPath && (c.id === 'claude-code' || c.id === 'codex' || c.id === 'opencode' || c.id === 'pi') && (
              <span style={{ color: 'var(--ink-muted)' }}>检测到了用户配置。确认终端能运行该助手后，点「重新检测」。</span>
            )}
            {setup && (
              <>
                <span style={{ color: 'var(--ink-muted)' }}>{setup.hint}</span>
                <CopyLine text={setup.text} />
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** 设置页「本地 Agent（MCP）」打开后的说明：连接状态、本机检测、各助手的接入方式、测试连接 */
export function AgentApiDetails() {
  const enabled = useSandglassStore((s) => s.settings.agentApiEnabled);
  const access = useSandglassStore((s) => s.agentAccess);
  const busy = useSandglassStore((s) => s.agentAccessBusy);
  const configure = useSandglassStore((s) => s.configureAgentAccess);
  const [env, setEnv] = useState<AgentEnv | null>(null);
  const [checking, setChecking] = useState(false);
  const [test, setTest] = useState<AgentSelfTest | 'running' | null>(null);
  const desktop = isTauriRuntime();

  const detect = useCallback(async () => {
    setChecking(true);
    try {
      setEnv(await checkAgentEnv());
    } catch {
      setEnv(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (desktop) void detect();
  }, [desktop, detect, enabled]);

  const info = access?.info;
  if (!enabled) {
    return access?.error ? <p role="status" className="pb-4 text-xs text-[var(--danger)]">{access.error}</p> : null;
  }
  const prompt = env && setupPrompt(env);
  const quiet = 'flex h-7 items-center gap-1.5 rounded-[var(--radius-btn)] px-2.5 text-xs font-medium hover:bg-[var(--bg-hover)] disabled:opacity-50';

  return (
    <div className="flex flex-col gap-3 pb-4 pt-1 text-xs">
      <p style={{ color: 'var(--ink-secondary)' }}>
        {info && `接口已在本机 127.0.0.1:${info.port} 上监听，连接信息写在 ${info.configPath}（只有你的账户能读，每次打开都会换新令牌）。`}
        {desktop && isWindows && ' Windows 离线读取建议使用 Node 22.13 以上的 LTS 版本，写入需要保持流沙运行。'}
        {!desktop && '浏览器预览里没有本地接口；在桌面版里打开后才能连接。'}
        {desktop && !info && !access?.error && '正在启动接口…'}
      </p>
      {access?.error && (
        <div className="flex flex-wrap items-center gap-2 text-[var(--danger)]" role="status">
          <span>{access.error}</span>
          {!info && <button type="button" className={quiet} disabled={busy} onClick={() => void configure(true, true)}>重试启动</button>}
        </div>
      )}

      {desktop ? (
        <div className="flex flex-col gap-2 rounded-[var(--radius-md)] p-3" style={{ border: '1px solid var(--hairline)' }}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold" style={{ color: 'var(--ink-secondary)' }}>
              本机的 AI 助手
            </span>
            <button type="button" onClick={() => void detect()} disabled={checking} className={quiet} style={{ color: 'var(--ink-secondary)' }}>
              {checking ? <LoaderCircle size={12} className="animate-spin" /> : <RefreshCw size={12} />}
              重新检测
            </button>
          </div>
          {!env ? (
            <span style={{ color: 'var(--ink-muted)' }}>{checking ? '正在检测 Node 和已安装的助手…' : '没检测到结果'}</span>
          ) : (
            <>
              <div className="flex items-center gap-2 py-1" style={{ color: env.node.ok ? 'var(--ink-secondary)' : 'var(--warning)' }}>
                {env.node.ok ? <Check size={12} style={{ color: 'var(--success)' }} /> : <CircleAlert size={12} />}
                {env.node.ok
                  ? `Node ${env.node.version}（${env.node.path}）`
                  : env.node.version
                    ? `Node ${env.node.version} 太旧了，需要 18 或更高版本`
                    : '没找到 Node：MCP 桥要用 Node 18 或更高版本运行，先到 nodejs.org 装一个'}
              </div>
              {!env.bridgePath && <span style={{ color: 'var(--warning)' }}>找不到 MCP 桥，请从完整的流沙桌面应用打开此设置。</span>}
              {prompt && (
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-wrap items-center gap-2 pb-1">
                  <CopyButton text={prompt} label="复制配置提示词" className={`${quiet} bg-[var(--badge-bg)] text-[var(--ink-primary)] motion-safe:transition motion-safe:active:scale-95`} />
                  <span style={{ color: 'var(--ink-muted)' }}>发给一个能操作本机文件和终端的助手，批量登记下方可接入的客户端。</span>
                </motion.div>
              )}
              {env.clients.map((c) => (
                <ClientRow key={c.id} c={c} env={env} />
              ))}
              <div className="mt-1 flex flex-wrap items-center gap-2 pt-2" style={{ borderTop: '1px solid var(--hairline)' }}>
                <button
                  type="button"
                  disabled={!env.node.ok || !env.bridgePath || test === 'running'}
                  onClick={() => {
                    setTest('running');
                    void selfTestAgent().then(setTest).catch((e) => setTest({ ok: false, toolCount: 0, todoCount: null, millis: 0, error: String(e) }));
                  }}
                  className={quiet}
                  style={{ background: 'var(--badge-bg)', color: 'var(--ink-primary)' }}
                >
                  {test === 'running' ? <LoaderCircle size={12} className="animate-spin" /> : <Plug size={12} />}
                  测试连接
                </button>
                {test && test !== 'running' && (
                  <span style={{ color: test.ok ? 'var(--success)' : 'var(--danger)' }}>
                    {test.ok
                      ? `通了：${test.toolCount} 个工具，读到今天要做 ${test.todoCount ?? 0} 项（${(test.millis / 1000).toFixed(1)} 秒）`
                      : `没通：${test.error}`}
                  </span>
                )}
              </div>
              <span style={{ color: 'var(--ink-muted)' }}>
                「测试连接」会启动一次 MCP 桥，从运行中的流沙实时读取今天的待办。助手登记检测以本机用户配置为准。
              </span>
            </>
          )}
        </div>
      ) : null}

      <p style={{ color: 'var(--ink-muted)' }}>
        接入后直接跟助手说就行：「看看我今天该先做什么」「论文那个拖了好几次的任务帮我拆一下」「阶段 2 超期了，帮我往后顺一周」「把这周的周报写成发给导师的一段话」。
        助手能读写项目、阶段、任务、交付物、笔记和专注计时；改动前会先列方案给你确认，删除任务和把项目标为已完成要你在流沙里点确认。
        流沙没开时只能读（读的是最近一次保存的数据）；关掉这个开关后，读和写都不提供。
      </p>
    </div>
  );
}
