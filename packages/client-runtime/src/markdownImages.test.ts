import { describe, expect, it } from "vite-plus/test";

import { classifyMarkdownImageSource, embedMarkdownMediaLinks } from "./markdownImages.js";

describe("classifyMarkdownImageSource", () => {
  it.each([
    ["images/result.png", "/workspace/project", "/workspace/project/images/result.png"],
    [
      "images\\result.png",
      "C:\\Users\\dara\\project",
      "C:\\Users\\dara\\project\\images\\result.png",
    ],
    ["file:///workspace/project/image%20one.png", null, "/workspace/project/image one.png"],
  ])("maps %s to a workspace file", (source, workspaceRoot, path) => {
    expect(classifyMarkdownImageSource(source, workspaceRoot)).toEqual({
      _tag: "WorkspaceFile",
      path,
      ...(source.startsWith("file:") ? {} : { relative: true }),
    });
  });

  it.each(["image.png", "javascript:alert(1)"])(
    "blocks unsupported or unresolved source %s",
    (source) => {
      expect(classifyMarkdownImageSource(source)).toEqual({ _tag: "Blocked" });
    },
  );

  // Loading these makes Windows send the user's NTLM credentials to the named host.
  it.each([
    "file://attacker.test/share/cat.jpg",
    "\\\\attacker.test\\share\\cat.jpg",
    "\\\\server\\other\\cat.jpg",
  ])("blocks network path %s outside the project", (source) => {
    expect(classifyMarkdownImageSource(source, "\\\\server\\share\\project")).toEqual({
      _tag: "Blocked",
    });
  });
});

describe("embedMarkdownMediaLinks", () => {
  it.each([
    ["- [a.jpg](C:/x/a.jpg) (five)", "- ![a.jpg](C:/x/a.jpg) (five)"],
    ["[clip](<out dir/a.mp4>)", "![clip](<out dir/a.mp4>)"],
    ["see `C:\\x\\a.png`", "see ![a.png](<C:/x/a.png>)"],
  ])("embeds %s", (source, expected) => {
    expect(embedMarkdownMediaLinks(source)).toBe(expected);
  });

  it.each([
    "![a](a.png)",
    "[page](https://example.com/a.png)",
    "[notes](notes.md)",
    "`[a](a.png)` and `a.png`",
    "```\n[a](a.png)\n```",
  ])("leaves %s alone", (source) => {
    expect(embedMarkdownMediaLinks(source)).toBe(source);
  });
});
