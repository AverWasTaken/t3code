// Fenced code as the AI Elements Code Block: outlined block, header with the title and actions.
// Highlighting stays T3's (worker Shiki, cached). The rest is upstream's MarkdownCodeBlock, which the
// app loads this file in place of (see ../swap.vite.ts).
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, PlayIcon, WrapTextIcon } from "lucide-react";
import { useState, type ComponentProps } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { hasSpecificPierreIconForFileName, syntheticFileNameForLanguageId } from "~/pierre-icons";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { reportMarkdownActionFailure } from "../../chat/markdownActionFailure";
import type * as Upstream from "../../chat/MarkdownCodeBlock";
import { PierreEntryIcon } from "../../chat/PierreEntryIcon";
import {
  codeBlockVariants,
  CodeBlockActions,
  CodeBlockHeader,
  CodeBlockTitle,
} from "../ui/code-block";

export * from "../../chat/MarkdownCodeBlock";

const THREAD_FIND_IGNORE_PROPS = {
  "data-thread-find-ignore": "",
} as React.HTMLAttributes<HTMLDivElement>;

export function MarkdownCodeBlockFrame({
  as: Wrapper = "div",
  language,
  fenceTitle,
  theme,
  wrapped = true,
  title,
  actions,
  headerProps,
  children,
}: ComponentProps<typeof Upstream.MarkdownCodeBlockFrame>) {
  return (
    <Wrapper
      dir="ltr"
      data-slot="code-block"
      data-variant="default"
      data-size="sm"
      className={cn(
        codeBlockVariants({ variant: "default" }),
        "chat-markdown-codeblock my-[0.65rem] text-start leading-snug",
      )}
      data-language={language}
      data-wrap={wrapped ? "true" : "false"}
    >
      <CodeBlockHeader
        {...headerProps}
        className={cn("chat-markdown-codeblock-header select-none", headerProps?.className)}
      >
        <CodeBlockTitle className="inline-flex min-w-0 items-center gap-1.5">
          {title ?? <TitleContent fenceTitle={fenceTitle} language={language} theme={theme} />}
        </CodeBlockTitle>
        {actions ? <CodeBlockActions>{actions}</CodeBlockActions> : null}
      </CodeBlockHeader>
      {children}
    </Wrapper>
  );
}

function TitleContent({
  fenceTitle,
  language,
  theme,
}: {
  fenceTitle: string | null;
  language: string;
  theme: "light" | "dark";
}) {
  const fileName = fenceTitle ?? syntheticFileNameForLanguageId(language);
  return (
    <>
      {fenceTitle || hasSpecificPierreIconForFileName(fileName) ? (
        <PierreEntryIcon pathValue={fileName} kind="file" theme={theme} className="size-3.5" />
      ) : null}
      <span className="truncate">{fenceTitle ?? language}</span>
    </>
  );
}

function ActionButton({
  label,
  onClick,
  pressed,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  children: React.ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          type="button"
          variant={pressed ? "secondary" : "ghost-muted"}
          size="icon-xs"
          aria-pressed={pressed}
          onClick={onClick}
          aria-label={label}
        />
      }
    >
      {children}
    </SharedTooltipTrigger>
  );
}

export function MarkdownCodeBlock({
  code,
  language,
  fenceTitle,
  theme,
  onRunShellCommand,
  isStreaming,
  viewToggle,
  canWrap = true,
  diagram = false,
  children,
}: ComponentProps<typeof Upstream.MarkdownCodeBlock>) {
  const gt = useGT();
  const { copyToClipboard, isCopied: copied } = useCopyToClipboard({
    timeout: 1200,
    onError: (cause) =>
      reportMarkdownActionFailure(
        { operation: "copy-code-block", language, ...(fenceTitle ? { fenceTitle } : {}) },
        cause,
      ),
  });
  const defaultWrapped = useClientSettings((settings) => settings.wordWrap);
  const [wrapOverride, setWrapOverride] = useState<boolean | null>(null);
  const wrapped = wrapOverride ?? defaultWrapped;
  const command = code.trim();
  const canRun =
    onRunShellCommand !== undefined &&
    !isStreaming &&
    /^(?:sh|bash|zsh|fish|shell|powershell|pwsh)$/.test(language) &&
    code.endsWith("\n") &&
    command.length > 0 &&
    !command.endsWith("\\") &&
    // Control and invisible format characters (bidi overrides, zero-width) can
    // make the rendered command differ from what the terminal would receive.
    !/[\p{Cc}\p{Cf}]/u.test(code.slice(0, -1));

  const copyButton = (
    <ActionButton
      label={copied ? gt`Copied` : gt`Copy code`}
      onClick={() => copyToClipboard(code.endsWith("\n") ? code.slice(0, -1) : code)}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </ActionButton>
  );

  if (diagram) {
    return (
      <div className="my-[0.65rem] border border-transparent" data-language={language}>
        <div className="flex items-center justify-end gap-0.5 pt-1.5 pr-1.5 select-none">
          {viewToggle}
          {copyButton}
        </div>
        {children}
      </div>
    );
  }

  return (
    <MarkdownCodeBlockFrame
      language={language}
      fenceTitle={fenceTitle}
      theme={theme}
      wrapped={canWrap && wrapped}
      headerProps={THREAD_FIND_IGNORE_PROPS}
      actions={
        <span
          className="flex items-center gap-0.5"
          role="toolbar"
          aria-label={gt`Code block actions`}
        >
          {canWrap ? (
            <ActionButton
              label={wrapped ? gt`Disable line wrap` : gt`Wrap lines`}
              pressed={wrapped}
              onClick={() => setWrapOverride(!wrapped)}
            >
              <WrapTextIcon />
            </ActionButton>
          ) : null}
          {canRun ? (
            <ActionButton label={gt`Run in terminal`} onClick={() => onRunShellCommand(command)}>
              <PlayIcon />
            </ActionButton>
          ) : null}
          {viewToggle}
          {copyButton}
        </span>
      }
    >
      {children}
    </MarkdownCodeBlockFrame>
  );
}
