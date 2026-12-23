import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type ChatAttachment,
  type EnvironmentId,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES,
  type UserTodo,
  type UserTodoStatus,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { CircleCheckIcon, CircleIcon, CircleXIcon, PaperclipIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useAssetUrlState } from "../../assets/assetUrls";
import {
  awaitAttachmentUploads,
  getUploadedAttachments,
  releaseAttachmentUpload,
  startAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import { randomUUID } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { OptionRadio } from "../chat/ComposerPendingUserInputPanel";
import { CheckboxMark } from "../ui/checkbox";
import { textDirection } from "~/textDirection";
import { cn } from "../../lib/utils";
import { useUserTodoKindLabel } from "./UserTodoRow";
import {
  draftAction,
  EMPTY_USER_TODO_DRAFT,
  type UserTodoDraft,
  useUserTodoDrafts,
} from "./userTodoDrafts";
import type { ComposerFileAttachment, ComposerImageAttachment } from "../../composerDraftStore";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";

function TodoAttachment({
  environmentId,
  attachment,
}: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatAttachment;
}) {
  const asset = useAssetUrlState(environmentId, {
    _tag: "attachment",
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType: attachment.mimeType,
    // Without this an SVG or PDF is served as a download and cannot be shown.
    ...(attachment.mimeType.startsWith("image/") || attachment.mimeType === "application/pdf"
      ? { disposition: "inline" as const }
      : {}),
  });
  if (asset._tag !== "Success") {
    return <p className="text-muted-foreground text-xs">{attachment.name}</p>;
  }
  if (attachment.mimeType.startsWith("image/")) {
    return (
      <a href={asset.url} target="_blank" rel="noreferrer">
        <img src={asset.url} alt={attachment.name} className="max-h-96 rounded-md border" />
      </a>
    );
  }
  if (attachment.mimeType.startsWith("video/")) {
    return <video src={asset.url} controls preload="metadata" className="max-h-96 rounded-md" />;
  }
  return (
    <a
      href={asset.url}
      target="_blank"
      rel="noreferrer"
      className="text-primary text-sm underline"
      download={attachment.name}
    >
      {attachment.name}
    </a>
  );
}

const toComposerAttachment = (file: File): ComposerImageAttachment | ComposerFileAttachment => {
  const fields = {
    id: randomUUID(),
    name: file.name || "file",
    mimeType: file.type || "application/octet-stream",
    sizeBytes: file.size,
    file,
  };
  return PROVIDER_SEND_TURN_SUPPORTED_IMAGE_MIME_TYPES.some((type) => type === file.type) &&
    file.size <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
    ? // The upload reads the file itself; no preview is drawn from this.
      { ...fields, type: "image", previewUrl: "" }
    : { ...fields, type: "file" };
};

const ACTION_ICON = {
  answer: { Icon: CircleCheckIcon, className: "text-success-foreground" },
  done: { Icon: CircleCheckIcon, className: "text-success-foreground" },
  dismiss: { Icon: CircleXIcon, className: "text-muted-foreground" },
} as const;

/** The thread's open items, ticked as each is dealt with. */
function ReplyList({
  todos,
  currentId,
  drafts,
  onSelect,
}: {
  readonly todos: ReadonlyArray<UserTodo>;
  readonly currentId: UserTodo["id"];
  readonly drafts: Partial<Record<UserTodo["id"], UserTodoDraft>>;
  readonly onSelect: (id: UserTodo["id"]) => void;
}) {
  const gt = useGT();
  const state = {
    answer: gt`Answered`,
    done: gt`Done`,
    dismiss: gt`Dismissed`,
  };
  return (
    <nav
      aria-label={gt`Open to-do items`}
      className="flex max-h-32 shrink-0 flex-col gap-0.5 overflow-y-auto border-b p-2 sm:max-h-none sm:w-52 sm:border-e sm:border-b-0"
    >
      {todos.map((item) => {
        const action = draftAction(drafts[item.id] ?? EMPTY_USER_TODO_DRAFT);
        const { Icon, className } = action
          ? ACTION_ICON[action]
          : { Icon: CircleIcon, className: "text-muted-foreground/50" };
        return (
          <button
            key={item.id}
            type="button"
            aria-current={item.id === currentId ? "true" : undefined}
            onClick={() => onSelect(item.id)}
            className={cn(
              "flex w-full cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-left text-xs outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              item.id === currentId && "bg-muted",
            )}
          >
            <Icon
              aria-label={action ? state[action] : gt`Not dealt with`}
              className={cn("size-4 shrink-0", className)}
            />
            <span className="line-clamp-2 min-w-0 break-words" dir={textDirection(item.title)}>
              {item.title}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/**
 * One item, or every open item of its thread side by side. With several, Done, Dismiss and
 * answers only mark the items; Send delivers them together as one message.
 */
export function UserTodoDialog({
  environmentId,
  todo,
  openInThread,
  onSelect,
  onClose,
  onOpenThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly todo: UserTodo;
  readonly openInThread: ReadonlyArray<UserTodo>;
  readonly onSelect: (id: UserTodo["id"]) => void;
  readonly onClose: () => void;
  readonly onOpenThread?: ((todo: UserTodo) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const canOperate = useAtomValue(serverEnvironment.answerUserTodo.permissionAtom(environmentId));
  const answerTodo = useAtomCommand(serverEnvironment.answerUserTodo, { label: "to-do answer" });
  const setStatus = useAtomCommand(serverEnvironment.setUserTodoStatus, { label: "to-do status" });
  const drafts = useUserTodoDrafts((state) => state.drafts);
  const update = useUserTodoDrafts((state) => state.update);
  const clear = useUserTodoDrafts((state) => state.clear);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const disabled = busy || !canOperate;
  const kind = useUserTodoKindLabel(todo.kind);
  const draft = drafts[todo.id] ?? EMPTY_USER_TODO_DRAFT;
  const { picked, note, files, mark } = draft;
  const batch = todo.status === "open" && openInThread.length > 1;
  const action = draftAction(draft);
  // What Send would deliver: every marked item of the list, or just this one.
  const ready = (batch ? openInThread : [todo]).filter(
    (item) => draftAction(drafts[item.id] ?? EMPTY_USER_TODO_DRAFT) !== null,
  );
  const patch = (change: Partial<UserTodoDraft>) => update(todo.id, () => change);
  const toggle = (value: string) =>
    patch({
      picked: picked.includes(value)
        ? picked.filter((other) => other !== value)
        : todo.multiple
          ? [...picked, value]
          : [value],
    });
  const addFiles = (added: ReadonlyArray<File>) =>
    patch({ files: [...files, ...added].slice(0, 8) });

  const showNext = () => {
    const at = openInThread.findIndex((item) => item.id === todo.id);
    const next = [...openInThread.slice(at + 1), ...openInThread.slice(0, at)].find(
      (item) => draftAction(drafts[item.id] ?? EMPTY_USER_TODO_DRAFT) === null,
    );
    if (next) onSelect(next.id);
  };
  const toggleMark = (value: "done" | "dismiss") => {
    const set = mark !== value;
    patch({ mark: set ? value : null });
    if (set) showNext();
  };

  const report = (error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Could not update the to-do item`,
        description: thrownErrorMessage(error, m) ?? String(error),
      }),
    );
  };

  const changeStatus = async (status: UserTodoStatus) => {
    setBusy(true);
    const result = await setStatus({ environmentId, input: { id: todo.id, status } });
    setBusy(false);
    if (result._tag !== "Failure") {
      clear([todo.id]);
      return onClose();
    }
    if (!isAtomCommandInterrupted(result)) report(squashAtomCommandFailure(result));
  };

  const send = async () => {
    setBusy(true);
    const prepared = ready.map((item) => {
      const itemDraft = drafts[item.id] ?? EMPTY_USER_TODO_DRAFT;
      // In the order offered, not the order clicked.
      const chosen = item.options.filter((value) => itemDraft.picked.includes(value)).join(", ");
      return {
        id: item.id,
        action: draftAction(itemDraft)!,
        text: [chosen, itemDraft.note.trim()].filter(Boolean).join("\n\n"),
        images: itemDraft.files.map(toComposerAttachment),
      };
    });
    const uploads = prepared.flatMap((reply) => reply.images);
    for (const image of uploads) startAttachmentUpload({ environmentId, image });
    await awaitAttachmentUploads(uploads.map((image) => image.id));
    const release = () => {
      for (const image of uploads) releaseAttachmentUpload(image.id);
      setBusy(false);
    };
    const replies = [];
    for (const { images, ...reply } of prepared) {
      const attachments = getUploadedAttachments({ environmentId, images });
      if (attachments === null) {
        release();
        return report(new Error(gt`A file did not upload.`));
      }
      replies.push({ ...reply, attachments });
    }
    const result = await answerTodo({ environmentId, input: { replies } });
    release();
    if (result._tag !== "Failure") {
      clear(replies.map((reply) => reply.id));
      return onClose();
    }
    if (!isAtomCommandInterrupted(result)) report(squashAtomCommandFailure(result));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* Long bodies scroll inside the panel instead of stretching the dialog to the window edges. */}
      <DialogPopup className={cn("sm:max-h-[min(40rem,80dvh)]", batch && "max-w-3xl")}>
        <div className="flex min-h-0 flex-col sm:flex-row">
          {batch ? (
            <ReplyList
              todos={openInThread}
              currentId={todo.id}
              drafts={drafts}
              onSelect={onSelect}
            />
          ) : null}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <DialogHeader>
              <DialogTitle>{todo.title}</DialogTitle>
              <DialogDescription>
                {kind}
                {" · "}
                {onOpenThread ? (
                  <button type="button" className="underline" onClick={() => onOpenThread(todo)}>
                    {todo.threadTitle}
                  </button>
                ) : (
                  todo.threadTitle
                )}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col gap-3">
                {todo.body ? (
                  <ChatMarkdown
                    text={todo.body}
                    cwd={undefined}
                    threadRef={scopeThreadRef(environmentId, todo.threadId)}
                  />
                ) : null}
                {todo.attachments.map((attachment) => (
                  <TodoAttachment
                    key={attachment.id}
                    environmentId={environmentId}
                    attachment={attachment}
                  />
                ))}
                {todo.answer ? (
                  <p className="text-muted-foreground text-sm">
                    <T>Your answer:</T> {todo.answer}
                  </p>
                ) : null}
                {todo.status === "open" && todo.options.length > 0 ? (
                  <div
                    role="group"
                    aria-label={gt`Answer choices`}
                    // At most three across; the rest wrap into rows.
                    className={cn(
                      "grid grid-cols-1 gap-2",
                      todo.options.length === 2 && "sm:grid-cols-2",
                      todo.options.length > 2 && "sm:grid-cols-3",
                    )}
                  >
                    {todo.options.map((value) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={picked.includes(value)}
                        disabled={disabled}
                        // Pressing a chosen one again clears it.
                        onClick={() => toggle(value)}
                        className={cn(
                          "flex min-w-0 cursor-pointer items-start gap-2.5 rounded-md border px-2.5 py-2 text-left outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-primary/25 focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-50",
                          picked.includes(value)
                            ? "border-primary bg-primary/10 text-foreground"
                            : "border-border text-foreground/70 hover:bg-muted/30",
                        )}
                      >
                        <span className="pointer-events-none flex h-5 shrink-0 items-center">
                          {todo.multiple ? (
                            <CheckboxMark checked={picked.includes(value)} variant="contrast" />
                          ) : (
                            <OptionRadio checked={picked.includes(value)} />
                          )}
                        </span>
                        <span
                          className="min-w-0 text-sm font-medium break-words"
                          dir={textDirection(value)}
                        >
                          {value}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {todo.status === "open" ? (
                  <div>
                    <Textarea
                      aria-label={gt`Your answer`}
                      placeholder={todo.options.length > 0 ? gt`Add a note` : gt`Your answer`}
                      value={note}
                      onChange={(event) => patch({ note: event.target.value })}
                      onPaste={(event) => {
                        const pasted = [...event.clipboardData.files];
                        if (pasted.length === 0) return;
                        event.preventDefault();
                        addFiles(pasted);
                      }}
                    />
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <Button
                        variant="ghost-muted"
                        size="xs"
                        disabled={disabled}
                        onClick={() => fileInput.current?.click()}
                      >
                        <PaperclipIcon />
                        <T>Attach</T>
                      </Button>
                      {files.map((file, index) => (
                        <Button
                          key={`${file.name}-${file.lastModified}-${file.size}`}
                          variant="secondary"
                          size="xs"
                          aria-label={gt`Remove ${{ name: file.name }}`}
                          disabled={disabled}
                          onClick={() => patch({ files: files.filter((_, at) => at !== index) })}
                        >
                          {file.name}
                          <XIcon />
                        </Button>
                      ))}
                    </div>
                    <input
                      ref={fileInput}
                      type="file"
                      multiple
                      hidden
                      onChange={(event) => {
                        const picked = [...(event.target.files ?? [])];
                        event.target.value = "";
                        addFiles(picked);
                      }}
                    />
                  </div>
                ) : null}
              </div>
            </DialogPanel>
            <DialogFooter>
              {batch ? (
                <>
                  <Button
                    variant="ghost"
                    aria-pressed={mark === "dismiss"}
                    disabled={disabled}
                    onClick={() => toggleMark("dismiss")}
                  >
                    {mark === "dismiss" ? <T>Keep</T> : <T>Dismiss</T>}
                  </Button>
                  {action === "answer" ? (
                    <Button variant="outline" disabled={disabled} onClick={showNext}>
                      <T>Next</T>
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      aria-pressed={mark === "done"}
                      disabled={disabled}
                      onClick={() => toggleMark("done")}
                    >
                      {mark === "done" ? <T>Not done</T> : <T>Done</T>}
                    </Button>
                  )}
                  <Button disabled={disabled || ready.length === 0} onClick={send}>
                    {gt`Send ${{ count: ready.length }} of ${{ total: openInThread.length }}`}
                  </Button>
                </>
              ) : todo.status === "open" ? (
                <>
                  <Button
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => changeStatus("dismissed")}
                  >
                    <T>Dismiss</T>
                  </Button>
                  {/* One main action: it sends what was written, else just closes the item. */}
                  <Button
                    disabled={disabled}
                    onClick={() => (action === "answer" ? send() : changeStatus("done"))}
                  >
                    {action === "answer" ? <T>Send answer</T> : <T>Mark done</T>}
                  </Button>
                </>
              ) : (
                <Button variant="outline" disabled={disabled} onClick={() => changeStatus("open")}>
                  <T>Reopen</T>
                </Button>
              )}
            </DialogFooter>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
