import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useState } from "react";

import { useAssetUrlState } from "../../assets/assetUrls";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";
import { HtmlRenderFrame } from "../chat/HtmlRenderFrame";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { AttachmentImage } from "../media/AttachmentImage";
import { MediaVideoPlayer } from "../media/MediaVideoPlayer";
import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";

/** The room an HTML page gets; a to-do file carries no measured height as a chat render does. */
const HTML_HEIGHT = 420;

interface Props {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly attachment: ChatAttachment;
}

/** One file of a to-do item, shown with the chat's own viewers. */
export function TodoAttachment(props: Props) {
  const { environmentId, attachment } = props;
  if (/\.html?$/i.test(attachment.name)) {
    return (
      <HtmlRenderFrame
        environmentId={environmentId}
        htmlRender={{
          attachmentId: attachment.id,
          title: attachment.name.replace(/\.html?$/i, ""),
          height: HTML_HEIGHT,
        }}
        threadRef={scopeThreadRef(environmentId, props.threadId)}
      />
    );
  }
  if (attachment.mimeType.startsWith("image/") || attachment.mimeType.startsWith("video/")) {
    return <TodoMedia {...props} />;
  }
  return <TodoFile {...props} />;
}

function TodoMedia({ environmentId, attachment }: Props) {
  const video = attachment.mimeType.startsWith("video/");
  const resource = {
    _tag: "attachment" as const,
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType: attachment.mimeType,
    // Without this an SVG is served as a download and cannot be shown.
    ...(video ? {} : { disposition: "inline" as const }),
  };
  const asset = useAssetUrlState(environmentId, resource);
  const [expanded, setExpanded] = useState(false);
  const src = asset._tag === "Success" ? asset.url : null;
  const actionsSource = {
    kind: video ? ("video" as const) : ("image" as const),
    name: attachment.name,
    src,
    asset: { environmentId, resource },
  };
  if (video) {
    return (
      <MediaVideoPlayer
        src={src}
        sourceFailed={asset._tag === "Failure"}
        label={attachment.name}
        actionsSource={actionsSource}
        className="max-h-96 w-full"
      />
    );
  }
  if (src === null) {
    return <p className="text-muted-foreground text-xs">{attachment.name}</p>;
  }
  return (
    <>
      <button type="button" className="cursor-zoom-in self-start" onClick={() => setExpanded(true)}>
        <AttachmentImage
          src={src}
          name={attachment.name}
          mimeType={attachment.mimeType}
          alt={attachment.name}
          className="max-h-96 max-w-full rounded-md border"
        />
      </button>
      {expanded ? (
        <ExpandedImageDialog
          preview={{
            images: [{ src, name: attachment.name, mimeType: attachment.mimeType, actionsSource }],
            index: 0,
          }}
          onClose={() => setExpanded(false)}
        />
      ) : null}
    </>
  );
}

/** A document, opened over the to-do item so reading it does not close the item. */
function TodoFile({ environmentId, threadId, attachment }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="xs" className="self-start" onClick={() => setOpen(true)}>
        {attachment.name}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="h-[80dvh] max-w-4xl overflow-hidden" showCloseButton={false}>
          <DialogTitle className="sr-only">{attachment.name}</DialogTitle>
          <AttachmentFilePreview
            name={attachment.name}
            mimeType={attachment.mimeType}
            sizeBytes={attachment.sizeBytes}
            asset={{ environmentId, attachmentId: attachment.id }}
            threadRef={scopeThreadRef(environmentId, threadId)}
            onClose={() => setOpen(false)}
          />
        </DialogPopup>
      </Dialog>
    </>
  );
}
