import { Dialog } from '../components/Dialogs';
import type { DamagedWorkspaceError } from '../services/persistence';

export function RepairDialog({
  damaged,
  busy,
  repair,
  close,
}: {
  damaged: DamagedWorkspaceError;
  busy: boolean;
  repair: () => void;
  close: () => void;
}) {
  return (
    <Dialog
      title="无法读取这个工作区"
      close={close}
      footer={
        <>
          <button onClick={close}>取消</button>
          <button className="primary-button" disabled={busy} onClick={repair}>
            修复并打开
          </button>
        </>
      }
    >
      <p>{damaged.message}</p>
      <p>{damaged.repair}</p>
      <p>修复前的数据会存入“恢复备份”，可以导出。</p>
    </Dialog>
  );
}
