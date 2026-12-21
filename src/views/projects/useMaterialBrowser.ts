import { useCallback, useEffect, useRef, useState } from 'react';
import { inspectMaterial, releaseVideo, type DirectoryListing, type MaterialAction, type MaterialTarget, type Preview } from '../../platform/materials';
import { readingOrder } from '../../components/materialPeekTrigger';
import { useSandglassStore } from '../../store/useSandglassStore';

type Folder = DirectoryListing & { relative: string; offset: number; recent: boolean };
type Selection = { target: MaterialTarget; preview: Preview; source: HTMLElement; files?: MaterialTarget[] };
type Request = { relative: string; action: MaterialAction; offset: number; source: HTMLElement };

export function useMaterialBrowser({ projectId, id, root, receipt, copy, mapRoot }: Omit<MaterialTarget, 'relative'>) {
  const [folder, setFolder] = useState<Folder>();
  const [selection, setSelection] = useState<Selection>();
  const [pending, setPending] = useState<Request>();
  const [failure, setFailure] = useState<{ request: Request; error: unknown }>();
  const current = useRef(0);
  const beforeRecent = useRef<Folder | undefined>(undefined);
  const video = useRef<string | null>(null);

  function cancel() {
    current.current++;
    if (video.current) releaseVideo(video.current);
    video.current = null;
  }
  useEffect(() => cancel, []);

  function closePreview() {
    cancel();
    setSelection(undefined);
    selection?.source.focus({ preventScroll: true });
  }

  function collapse() {
    cancel();
    beforeRecent.current = undefined;
    setPending(undefined);
    setFailure(undefined);
    setFolder(undefined);
  }

  const read = useCallback(async (source: HTMLElement, relative: string, action: MaterialAction = 'inspect', offset = 0) => {
    const seq = ++current.current;
    const target = { projectId, id, root, relative, ...(mapRoot && { mapRoot }), ...(receipt && { receipt, copy }) };
    const request = { source, relative, action, offset };
    const files = action === 'inspect' ? readingOrder(source, target) : undefined;
    setPending(request);
    setFailure(undefined);
    if (folder?.recent && action === 'inspect' && relative === folder.relative && beforeRecent.current) {
      setFolder(beforeRecent.current);
      beforeRecent.current = undefined;
      setPending(undefined);
      return;
    }
    try {
      // 新绑定可能尚在防抖保存中。先落盘再交由桌面端核对。
      if (!folder && !mapRoot) await useSandglassStore.getState().flushPersist(true).catch(() => { throw 'save'; });
      if (seq !== current.current) return;
      const result = await inspectMaterial(target, action, offset);
      if (seq !== current.current) {
        if (result.kind === 'video') releaseVideo(result.token);
        return;
      }
      if (result.kind === 'directory') {
        if (action === 'recent' && !folder?.recent) beforeRecent.current = folder;
        setFolder({ ...result, relative, offset, recent: action === 'recent' });
      } else if (result.kind !== 'opened') {
        if (result.kind === 'video') video.current = result.token;
        setSelection({ target, preview: result, source, files });
      }
    } catch (error) {
      if (seq === current.current) setFailure({ request, error });
    } finally {
      if (seq === current.current) setPending(undefined);
    }
  }, [projectId, id, root, receipt, copy, mapRoot, folder]);

  return { folder, selection, pending, failure, read, collapse, closePreview };
}
