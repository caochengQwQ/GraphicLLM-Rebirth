import { Dialog } from '../components/Dialogs';

export interface PendingDelete {
  execute: () => void;
  title?: string;
  downstream?: boolean;
}

export function DeleteDialog({ pendingDelete, close }: { pendingDelete: PendingDelete; close: () => void }) {
  return (
    <Dialog
      title="确认删除"
      close={close}
      footer={
        <>
          <button onClick={close}>取消</button>
          <button
            className="danger-button"
            onClick={() => {
              pendingDelete.execute();
              close();
            }}
          >
            确认删除
          </button>
        </>
      }
    >
      {pendingDelete.downstream && <p>此操作将断开下游引用，可改用归档以保留上下文。</p>}
      {pendingDelete.title && <p>{pendingDelete.title}</p>}
    </Dialog>
  );
}
