// Copy under a message as an AI Elements Message action: a ghost icon button with a tooltip that
// turns into a check once copied. Same props as components/chat/MessageCopyButton.tsx, which the app
// loads this file in place of (see ../swap.vite.ts).
import { useGT } from "gt-react";
import { CheckIcon, CopyIcon, type LucideIcon } from "lucide-react";
import { memo, useRef } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import {
  ANCHORED_COPY_TOAST_TIMEOUT_MS,
  showAnchoredCopyErrorToast,
} from "~/components/ui/anchoredCopyToast";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";

export * from "../../chat/MessageCopyButton";

export const MessageCopyButton = memo(function MessageCopyButton({
  text,
  label: labelProp,
  icon: Icon = CopyIcon,
  extraFlavors,
  size: _size,
  variant: _variant,
  className,
}: {
  text: string;
  label?: string;
  icon?: LucideIcon;
  extraFlavors?: Readonly<Record<string, string>>;
  size?: "xs" | "icon-xs";
  variant?: "outline" | "ghost";
  className?: string;
}) {
  const gt = useGT();
  const label = labelProp ?? gt`Copy message`;
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: (error: Error) => showAnchoredCopyErrorToast(ref, error),
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
    ...(extraFlavors ? { extraFlavors } : {}),
  });

  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={isCopied ? gt`Copied` : label}
          data-copied={isCopied || undefined}
          onClick={() => copyToClipboard(text)}
          ref={ref}
          type="button"
          size="icon-xs"
          variant="ghost-muted"
          className={className}
        />
      }
      label={<p>{label}</p>}
    >
      {isCopied ? <CheckIcon className="text-primary" /> : <Icon />}
    </SharedTooltipTrigger>
  );
});
