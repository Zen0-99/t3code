import type { UserTodoId, UserTodoReply } from "@t3tools/contracts";
import { create } from "zustand";

/** What the user has set on an item and not yet sent. */
export interface UserTodoDraft {
  readonly picked: ReadonlyArray<string>;
  readonly note: string;
  readonly files: ReadonlyArray<File>;
  readonly mark: "done" | "dismiss" | null;
}

export const EMPTY_USER_TODO_DRAFT: UserTodoDraft = {
  picked: [],
  note: "",
  files: [],
  mark: null,
};

/** How an item would be replied to if sent now, or null while it is untouched. */
export const draftAction = (draft: UserTodoDraft): UserTodoReply["action"] | null => {
  if (draft.mark === "dismiss") return "dismiss";
  if (draft.picked.length > 0 || draft.note.trim() !== "" || draft.files.length > 0) {
    return "answer";
  }
  return draft.mark;
};

/** Kept outside the dialog so closing it does not lose what was set. */
export const useUserTodoDrafts = create<{
  readonly drafts: Partial<Record<UserTodoId, UserTodoDraft>>;
  readonly update: (
    id: UserTodoId,
    change: (draft: UserTodoDraft) => Partial<UserTodoDraft>,
  ) => void;
  readonly clear: (ids: ReadonlyArray<UserTodoId>) => void;
}>((set) => ({
  drafts: {},
  update: (id, change) =>
    set(({ drafts }) => {
      const draft = drafts[id] ?? EMPTY_USER_TODO_DRAFT;
      return { drafts: { ...drafts, [id]: { ...draft, ...change(draft) } } };
    }),
  clear: (ids) =>
    set(({ drafts }) => {
      const next = { ...drafts };
      for (const id of ids) delete next[id];
      return { drafts: next };
    }),
}));
