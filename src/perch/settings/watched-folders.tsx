// "Watched folders" of either app's settings window: the rows (root-manager.tsx), the label being edited, and the dialog
// that adds one, which stands outside the section
import { useCallback, useRef, useState, type ReactNode } from "react";
import type { RootEntry } from "@/lib/settings-store";
import type { useRoots } from "../use-roots";
import { finishEdit } from "./edit-session";
import { RootAddDialog } from "./root-add-dialog";
import { RootManager, type Editing } from "./root-manager";

export function useWatchedFolders(
  rootsApi: ReturnType<typeof useRoots>,
  brokenIds: string[],
  dialogOpenAtFirst: boolean,
  about?: ReactNode,
): { rows: ReactNode; dialog: ReactNode } {
  const [editing, setEditing] = useState<Editing | null>(null);
  const [dialogOpen, setDialogOpen] = useState(dialogOpenAtFirst);

  // What is being edited, as a ref too: the first call that closes the edit decides save or not, and the blur that the
  // closing causes (Chromium and WebKit fire it when the focused field is removed) finds it already closed
  const editSession = useRef<Editing | null>(null);
  const openEdit = useCallback((next: Editing | null) => {
    editSession.current = next;
    setEditing(next);
  }, []);

  const closeEdit = useCallback(
    async (save: boolean) => {
      const toSave = finishEdit(editSession, save);
      setEditing(null);
      // An empty label keeps the original value (renameRoot refuses it)
      if (toSave) await rootsApi.renameRoot(toSave.id, toSave.draft);
    },
    [rootsApi.renameRoot],
  );
  const commitEdit = useCallback(() => closeEdit(true), [closeEdit]);
  const cancelEdit = useCallback(() => closeEdit(false), [closeEdit]);

  const removeRootRow = useCallback(
    async (id: string) => {
      await rootsApi.removeRoot(id);
      if (editSession.current?.id === id) openEdit(null);
    },
    [rootsApi.removeRoot, openEdit],
  );

  return {
    rows: (
      <RootManager
        about={about}
        roots={rootsApi.roots}
        perms={rootsApi.perms}
        brokenIds={brokenIds}
        editing={editing}
        addMessage={rootsApi.addMessage}
        onRequestAdd={() => setDialogOpen(true)}
        onRemove={(id) => void removeRootRow(id)}
        onStartEdit={(root: RootEntry) => openEdit({ id: root.id, draft: root.label })}
        onEditChange={(draft) => {
          if (editSession.current) openEdit({ ...editSession.current, draft });
        }}
        onCommitEdit={commitEdit}
        onCancelEdit={cancelEdit}
      />
    ),
    dialog: dialogOpen && (
      <RootAddDialog
        noneYet={rootsApi.roots.length === 0}
        onClose={() => setDialogOpen(false)}
        onChoose={(kind) => {
          setDialogOpen(false);
          void rootsApi.addRoot(kind);
        }}
      />
    ),
  };
}
