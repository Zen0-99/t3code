import {
  normalizeMarkdownLinkDestination,
  splitMarkdownLinkSearchAndHash,
} from "@t3tools/shared/markdownLinks";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";

export {
  classifyMarkdownImageSource,
  type MarkdownImageSource,
} from "@t3tools/shared/markdownLinks";

export function markdownImageSourceFragment(source: string): string {
  return splitMarkdownLinkSearchAndHash(normalizeMarkdownLinkDestination(source)).hash;
}

const CODE_SPAN_OR_LINK =
  /(?<!`)(`+)(?!`)([^\n]*?)(?<!`)\1(?!`)|(?<![!\\])\[([^\]\n]*)\]\((<[^<>\n]+>|[^()\s]+)\)/g;

const isLocalMedia = (destination: string) =>
  !/^(?!file:)[a-z][a-z\d+.-]+:/i.test(destination) && mediaKindFromPath(destination) !== null;

/**
 * Turns links to local pictures, videos and audio, and code spans holding their absolute path,
 * into embeds, for a surface where following a link would leave what is being read.
 */
export function embedMarkdownMediaLinks(markdown: string): string {
  let fence: string | null = null;
  return markdown
    .split("\n")
    .map((line) => {
      const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence !== null) {
        if (marker?.startsWith(fence)) fence = null;
        return line;
      }
      if (marker) {
        fence = marker;
        return line;
      }
      return line.replace(
        CODE_SPAN_OR_LINK,
        (match, ticks?: string, code?: string, label?: string, target?: string) => {
          if (ticks) {
            const path = code!.trim();
            if (!/^(?:[a-z]:[\\/]|\/(?!\/))/i.test(path) || !isLocalMedia(path)) return match;
            const name = path.split(/[\\/]/).at(-1)!;
            return `![${name.replace(/[[\]]/g, "")}](<${path.replaceAll("\\", "/")}>)`;
          }
          return isLocalMedia(target!.replace(/^<|>$/g, "")) ? `![${label}](${target})` : match;
        },
      );
    })
    .join("\n");
}
