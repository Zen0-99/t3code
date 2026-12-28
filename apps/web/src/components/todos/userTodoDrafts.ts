import type { UserTodoId } from "@t3tools/contracts/userTodo";
import { create } from "zustand";

/** What the user has set on an item and not yet sent. */
export interface UserTodoDraft {
  readonly picked: ReadonlyArray<string>;
  readonly note: string;
  readonly files: ReadonlyArray<File>;
}

export const EMPTY_USER_TODO_DRAFT: UserTodoDraft = {
  picked: [],
  note: "",
  files: [],
};

/** Whether there is something to send for an item. */
export const hasAnswer = (draft: UserTodoDraft): boolean =>
  draft.picked.length > 0 || draft.note.trim() !== "" || draft.files.length > 0;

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
