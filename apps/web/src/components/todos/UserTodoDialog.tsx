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
import { PaperclipIcon, XIcon } from "lucide-react";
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

/** Mounted only while an item is open, so its draft answer starts empty for each one. */
export function UserTodoDialog({
  environmentId,
  todo,
  onClose,
  onOpenThread,
}: {
  readonly environmentId: EnvironmentId;
  readonly todo: UserTodo;
  readonly onClose: () => void;
  readonly onOpenThread?: ((todo: UserTodo) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const canOperate = useAtomValue(serverEnvironment.answerUserTodo.permissionAtom(environmentId));
  const answerTodo = useAtomCommand(serverEnvironment.answerUserTodo, { label: "to-do answer" });
  const setStatus = useAtomCommand(serverEnvironment.setUserTodoStatus, { label: "to-do status" });
  const [picked, setPicked] = useState<ReadonlyArray<string>>([]);
  const toggle = (value: string) =>
    setPicked((current) =>
      current.includes(value)
        ? current.filter((other) => other !== value)
        : todo.multiple
          ? [...current, value]
          : [value],
    );
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<ReadonlyArray<File>>([]);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const disabled = busy || !canOperate;
  const kind = useUserTodoKindLabel(todo.kind);
  // In the order offered, not the order clicked.
  const chosen = todo.options.filter((value) => picked.includes(value)).join(", ");
  const answer = [chosen, note.trim()].filter(Boolean).join("\n\n");
  const hasAnswer = answer !== "" || files.length > 0;
  const addFiles = (added: ReadonlyArray<File>) =>
    setFiles((current) => [...current, ...added].slice(0, 8));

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
    if (result._tag !== "Failure") return onClose();
    if (!isAtomCommandInterrupted(result)) report(squashAtomCommandFailure(result));
  };

  const send = async () => {
    setBusy(true);
    const images = files.map(toComposerAttachment);
    for (const image of images) startAttachmentUpload({ environmentId, image });
    await awaitAttachmentUploads(images.map((image) => image.id));
    const attachments = getUploadedAttachments({ environmentId, images });
    if (attachments === null) {
      for (const image of images) releaseAttachmentUpload(image.id);
      setBusy(false);
      return report(new Error(gt`A file did not upload.`));
    }
    const result = await answerTodo({
      environmentId,
      input: { id: todo.id, text: answer, attachments },
    });
    for (const image of images) releaseAttachmentUpload(image.id);
    setBusy(false);
    if (result._tag !== "Failure") return onClose();
    if (!isAtomCommandInterrupted(result)) report(squashAtomCommandFailure(result));
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup>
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
                  onChange={(event) => setNote(event.target.value)}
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
                      onClick={() => setFiles(files.filter((_, at) => at !== index))}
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
          {todo.status === "open" ? (
            <>
              <Button variant="ghost" disabled={disabled} onClick={() => changeStatus("dismissed")}>
                <T>Dismiss</T>
              </Button>
              {/* One main action: it sends what was written, else just closes the item. */}
              <Button
                disabled={disabled}
                onClick={() => (hasAnswer ? send() : changeStatus("done"))}
              >
                {hasAnswer ? <T>Send answer</T> : <T>Mark done</T>}
              </Button>
            </>
          ) : (
            <Button variant="outline" disabled={disabled} onClick={() => changeStatus("open")}>
              <T>Reopen</T>
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
