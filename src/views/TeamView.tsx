import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Plus, RefreshCw, Users } from 'lucide-react';
import { EmptyState } from '../components/EmptyState';
import { PageAction, PageActionButton, PageStatus } from '../components/PageHeaderSlots';
import { compareTeamTasks, buildTeamProjection, sourceProgress, type RelayConfig, type TeamTask, type TeamWorkspace } from '../domain/teamRelay';
import { useSandglassStore } from '../store/useSandglassStore';
import { createRelaySourceId, loadRelayConfig, relayClient, saveRelayConfig } from '../platform/teamRelayClient';
import { uid } from '../domain/taskPatch';
import { isoDateOfTs } from '../utils/date';
/** 团队页：中继连接配置 + 本机项目进度发布 + 团队共享任务待办的读写。 */
export function TeamView() {
  const tasks = useSandglassStore((s) => s.tasks);
  const showToast = useSandglassStore((s) => s.showToast);
  const [config, setConfig] = useState<RelayConfig | null>(() => loadRelayConfig());
  const [editing, setEditing] = useState(() => !loadRelayConfig());
  const [draft, setDraft] = useState(() => {
    const c = loadRelayConfig();
    return {
      url: c?.url ?? 'http://127.0.0.1:8787',
      workspace: c?.workspace ?? 'team',
      token: c?.token ?? '',
      sourceName: c?.sourceName ?? '',
    };
  });
  const [workspace, setWorkspace] = useState<TeamWorkspace | null>(null);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refresh = async (next = config) => {
    if (!next) return;
    setBusy(true);
    setError('');
    try {
      setWorkspace(await relayClient.read(next));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (config) void refresh(config);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config?.url, config?.workspace, config?.token]);

  const teamTasks = useMemo(() => [...(workspace?.tasks ?? [])].sort(compareTeamTasks), [workspace]);
  const sources = workspace?.sources ?? [];
  const localPending = tasks.filter((t) => !t.done && !t.personalTodoLane).length;

  const connect = (e: FormEvent) => {
    e.preventDefault();
    const saved = saveRelayConfig({
      url: draft.url,
      workspace: draft.workspace,
      token: draft.token,
      sourceName: draft.sourceName || '我的节点',
      sourceId: config?.sourceId ?? createRelaySourceId(),
    });
    if (!saved) {
      setError('请填写 http(s) 中继地址、字母数字工作区、令牌和节点名称');
      return;
    }
    setConfig(saved);
    setEditing(false);
    showToast('已连接团队中继');
  };

  const publish = async () => {
    if (!config) return;
    setBusy(true);
    setError('');
    try {
      const s = useSandglassStore.getState();
      const projection = buildTeamProjection({
        projects: s.projects,
        tasks: s.tasks,
        focusSessions: s.focusSessions,
        dailyReviews: s.dailyReviews,
        dayGrades: s.dayGrades,
        notes: s.notes,
        dueItems: s.dueItems,
        settings: s.settings,
        demoSeed: s.demoSeed,
      }, config.sourceName);
      await relayClient.publish(config, projection);
      showToast(`已发布 ${projection.projects.length} 个项目的进度`);
      await refresh(config);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const saveTask = async (task: TeamTask) => {
    if (!config) return;
    setError('');
    try {
      await relayClient.saveTask(config, task);
      await refresh(config);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      await refresh(config);
    }
  };

  const addTask = async (e: FormEvent) => {
    e.preventDefault();
    const text = title.trim();
    if (!text || !config) return;
    const now = Date.now();
    setTitle('');
    await saveTask({ id: uid('team'), title: text, done: false, updatedAt: now, clientId: config.sourceId });
  };

  return (
    <div className="mx-auto flex max-w-[980px] flex-col gap-4 pb-10">
      <PageStatus>{config ? `${sources.length} 个节点 · ${teamTasks.filter((t) => !t.done).length} 条团队待办` : '未连接'}</PageStatus>
      <PageAction>
        {config && !editing && <>
          <PageActionButton icon={RefreshCw} label={busy ? '刷新中…' : '刷新'} onClick={() => void refresh()} />
          <PageActionButton icon={Plus} label="发布本机进度" onClick={() => void publish()} />
        </>}
      </PageAction>

      {error && <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>}

      {editing ? (
        <form onSubmit={connect} className="sg-l1 flex flex-col gap-3 p-4">
          <h2 className="sg-section-title">连接团队中继</h2>
          <p className="text-xs text-[var(--ink-muted)]">地址和令牌只保存在本机，不写进备份。磁盘文件只上传位置引用，不上传内容也不在团队页展示。</p>
          <label className="flex flex-col gap-1 text-xs">中继地址
            <input className="sg-bare rounded-[var(--radius-md)] bg-[var(--bg-field)] px-2.5 py-1.5 text-sm" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder="http://127.0.0.1:8787" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs">工作区
              <input className="sg-bare rounded-[var(--radius-md)] bg-[var(--bg-field)] px-2.5 py-1.5 text-sm" value={draft.workspace} onChange={(e) => setDraft({ ...draft, workspace: e.target.value })} placeholder="team" />
            </label>
            <label className="flex flex-col gap-1 text-xs">节点名称
              <input className="sg-bare rounded-[var(--radius-md)] bg-[var(--bg-field)] px-2.5 py-1.5 text-sm" value={draft.sourceName} onChange={(e) => setDraft({ ...draft, sourceName: e.target.value })} placeholder="我的工作台" />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-xs">访问令牌
            <input type="password" className="sg-bare rounded-[var(--radius-md)] bg-[var(--bg-field)] px-2.5 py-1.5 text-sm" value={draft.token} onChange={(e) => setDraft({ ...draft, token: e.target.value })} placeholder="RELAY_TOKEN" />
          </label>
          <div className="flex items-center gap-2">
            <button type="submit" className="px-btn-primary rounded-[var(--radius-md)] bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold">连接</button>
            {config && <button type="button" className="px-btn rounded-[var(--radius-md)] px-3 py-1.5 text-xs" onClick={() => setEditing(false)}>取消</button>}
          </div>
        </form>
      ) : config && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--ink-muted)]">
          <span>中继 {config.url} · 工作区 {config.workspace} · 本机节点 {config.sourceName}</span>
          <button type="button" className="sg-link" onClick={() => setEditing(true)}>修改配置</button>
          <span>本机待办 {localPending} 条</span>
        </div>
      )}

      {config && !editing && (
        <>
          <section aria-label="团队共享待办" className="flex flex-col gap-2">
            <h2 className="sg-section-title">团队共享待办</h2>
            <form onSubmit={(e) => void addTask(e)} className="flex items-center gap-2">
              <input className="sg-bare min-w-0 flex-1 rounded-[var(--radius-md)] bg-[var(--bg-field)] px-2.5 py-1.5 text-sm" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="加一条团队待办，所有人可见…" />
              <button type="submit" disabled={!title.trim() || busy} className="px-btn-primary rounded-[var(--radius-md)] bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold disabled:opacity-40">添加</button>
            </form>
            {teamTasks.length === 0 ? (
              <p className="py-4 text-center text-xs text-[var(--ink-muted)]">还没有团队待办，先加一条或发布本机进度</p>
            ) : (
              <ul className="sg-l1 divide-y divide-[var(--hairline)]">
                {teamTasks.map((task) => (
                  <li key={task.id} className="flex items-center gap-2.5 px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={`${task.done ? '取消完成' : '完成'}「${task.title}」`}
                      checked={task.done}
                      onChange={() => void saveTask({ ...task, done: !task.done, updatedAt: Date.now(), clientId: config.sourceId })}
                    />
                    <span className={task.done ? 'min-w-0 flex-1 truncate text-sm line-through text-[var(--ink-muted)]' : 'min-w-0 flex-1 truncate text-sm'}>{task.title}</span>
                    <span className="shrink-0 text-[11px] text-[var(--ink-muted)]">{task.clientId}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="团队节点进度" className="flex flex-col gap-3">
            <h2 className="sg-section-title">团队节点进度</h2>
            {sources.length === 0 ? (
              <EmptyState icon={Users} center className="py-10">
                <p>中继里还没有节点发布进度</p>
                <p className="text-xs">连上中继后点「发布本机进度」，项目阶段和待办会出现在这里</p>
              </EmptyState>
            ) : sources.map((source) => {
              const progress = sourceProgress(source);
              return (
                <article key={source.id} className="sg-l1 flex flex-col gap-2 p-3">
                  <header className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold">{source.name}</h3>
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      阶段 {progress.phasesDone}/{progress.phasesTotal} · 交付 {progress.delivered}/{progress.deliverablesTotal} · 待办 {progress.openTasks}/{progress.totalTasks} · {isoDateOfTs(source.updatedAt)} 更新
                    </span>
                  </header>
                  {source.projects.length === 0 ? <p className="text-xs text-[var(--ink-muted)]">这个节点没有发布项目</p> : source.projects.map((p) => {
                    const open = p.tasks.filter((t) => !t.done);
                    const phasesDone = p.phases.filter((m) => m.done).length;
                    return (
                      <div key={p.id} className="border-l-2 pl-2.5" style={{ borderColor: 'var(--hairline-strong)' }}>
                        <div className="flex flex-wrap items-baseline gap-2 text-xs">
                          <span className="font-semibold text-[var(--ink-primary)]">{p.title}</span>
                          <span className="text-[var(--ink-muted)]">阶段 {phasesDone}/{p.phases.length} · 未完成待办 {open.length}</span>
                          {p.deadline && <span className="text-[var(--ink-muted)]">截止 {p.deadline}</span>}
                        </div>
                        {open.length > 0 && (
                          <ul className="mt-1 flex flex-col gap-0.5 text-xs text-[var(--ink-secondary)]">
                            {open.map((t) => (
                              <li key={t.id} className="flex gap-2">
                                <span className="min-w-0 flex-1 truncate">· {t.title}</span>
                                {t.dueDate && <span className="shrink-0 text-[var(--ink-muted)]">{t.dueDate}</span>}
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })}
                  <p className="text-[11px] text-[var(--ink-muted)]">本机文件引用已随进度记录 {source.fileRefs?.length ?? 0} 条位置（不上传内容，不在团队页展示）</p>
                </article>
              );
            })}
          </section>
        </>
      )}
      {!config && !editing && <EmptyState icon={Users} center className="py-16"><p>先连接团队中继</p></EmptyState>}
      {!config && editing && <p className="text-xs text-[var(--ink-muted)]">保存后会读取工作区里已有的节点进度和团队待办。</p>}
    </div>
  );
}
