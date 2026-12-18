import { useEffect, useRef } from "react";

export interface ConfirmRequest {
  title: string;
  text: string;
  okLabel: string;
  resolve: (ok: boolean) => void;
}

export function ConfirmDialog({ request, onClose }: { request: ConfirmRequest; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const done = (ok: boolean) => {
    request.resolve(ok);
    onClose();
  };
  return (
    <dialog ref={ref} aria-labelledby="dlg-title" onCancel={(e) => { e.preventDefault(); done(false); }}>
      <h2 id="dlg-title">{request.title}</h2>
      <p className="muted" style={{ margin: 0 }}>{request.text}</p>
      <div className="actions">
        <button className="btn" type="button" onClick={() => done(false)}>Cancel</button>
        <button className={`btn btn-primary${/delete/i.test(request.okLabel) ? " btn-danger" : ""}`} type="button" onClick={() => done(true)}>{request.okLabel}</button>
      </div>
    </dialog>
  );
}
