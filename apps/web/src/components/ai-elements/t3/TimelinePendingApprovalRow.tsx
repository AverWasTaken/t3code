// A pending approval as the AI Elements Confirmation: an outlined Item with the question and its
// buttons. Same data and actions as components/chat/TimelinePendingApprovalRow.tsx, which the app
// loads this file in place of (see ../swap.vite.ts).
import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import { msg, T, useMessages, type Msg } from "gt-react";
import { ShieldIcon } from "lucide-react";
import { memo, use } from "react";

import { type PendingApproval } from "../../../session-logic";
import { InlineButton } from "../../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { ApprovalText } from "../../chat/ApprovalText";
import { ComposerPendingApprovalActions } from "../../chat/ComposerPendingApprovalActions";
import { PushHooksApprovalDetails } from "../../chat/PushHooksApprovalDetails";
import { ToolActivityIconView, type WorkEntryIconName } from "../../chat/TimelineToolActivityIcon";
import { TimelineRowCtx } from "../../chat/timelineRowContext";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemMedia,
  ItemTitle,
} from "../ui/item";

export * from "../../chat/TimelinePendingApprovalRow";

const APPROVAL_PRESENTATION = {
  command: {
    icon: "terminal",
    label: msg("Command approval"),
    detailLabel: msg({ context: "noun, shell command awaiting approval" })`Command`,
  },
  "file-change": {
    icon: "square-pen",
    label: msg("File change approval"),
    detailLabel: msg("File change"),
  },
  "file-read": { icon: "eye", label: msg("File read approval"), detailLabel: msg("File to read") },
  permission: {
    icon: "wrench",
    label: msg("App permission approval"),
    detailLabel: msg("Permission request"),
  },
  "mcp-elicitation": {
    icon: "hammer",
    label: msg("App access approval"),
    detailLabel: msg("App access request"),
  },
} satisfies Record<
  PendingApproval["requestKind"],
  { icon: WorkEntryIconName; label: string; detailLabel: string | Msg }
>;

export const TimelinePendingApprovalRow = memo(function TimelinePendingApprovalRow({
  approval,
}: {
  approval: PendingApproval;
}) {
  const { respondingRequestIds, canOperateThread, onRespondToApproval } = use(TimelineRowCtx);
  const m = useMessages();
  const presentation = APPROVAL_PRESENTATION[approval.requestKind];
  const { pushHooks } = approval;
  const label = pushHooks ? PUSH_HOOKS_APPROVAL_LABEL : presentation.label;
  const canRespond = approval.responseCapability === "live";
  return (
    <Item
      variant="outline"
      size="sm"
      role="group"
      aria-label={m(label)}
      data-v2-item-type="approval_request"
      className="my-1"
    >
      <ItemMedia variant="icon">
        <ToolActivityIconView
          icon={undefined}
          fallbackName={pushHooks ? "terminal" : presentation.icon}
          className="block size-4 shrink-0 stroke-2"
          muted={false}
        />
      </ItemMedia>
      <ItemContent className="min-w-0">
        <ItemTitle className="block w-full min-w-0 select-text! wrap-anywhere">
          {pushHooks ? (
            m(PUSH_HOOKS_APPROVAL_QUESTION)
          ) : (
            <ApprovalText
              text={approval.detail || m(presentation.label)}
              label={m(presentation.detailLabel)}
            />
          )}
        </ItemTitle>
        {pushHooks ? <PushHooksApprovalDetails pushHooks={pushHooks} /> : null}
        {approval.appName || approval.reason ? (
          <ItemDescription className="select-text wrap-anywhere">
            {[approval.appName, approval.reason].filter(Boolean).join(" · ")}
          </ItemDescription>
        ) : null}
      </ItemContent>
      {canRespond && onRespondToApproval ? (
        <ItemActions>
          <ComposerPendingApprovalActions
            requestId={approval.requestId}
            disabled={!canOperateThread}
            isResponding={respondingRequestIds.includes(approval.requestId)}
            canRespond={canRespond}
            options={approval.options}
            onRespondToApproval={onRespondToApproval}
          />
        </ItemActions>
      ) : null}
      <ItemFooter className="justify-start gap-2 text-xs">
        {canRespond ? (
          <span className="inline-flex items-center gap-1 text-warning">
            <ShieldIcon aria-hidden className="size-3 shrink-0" />
            <T>Waiting for approval</T>
          </span>
        ) : (
          <span className="text-warning">
            <T>Provider process is gone. Interrupt or restart the run to respond.</T>
          </span>
        )}
        {approval.fullAccessOverride ? (
          <Popover>
            <PopoverTrigger openOnHover render={<InlineButton tone="muted" />}>
              {m(FULL_ACCESS_OVERRIDE_QUESTION)}
            </PopoverTrigger>
            <PopoverPopup
              aria-label={m(FULL_ACCESS_OVERRIDE_QUESTION)}
              tooltipStyle
              side="top"
              className="max-w-[min(22rem,calc(100vw-2rem))] whitespace-normal"
            >
              {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
            </PopoverPopup>
          </Popover>
        ) : null}
      </ItemFooter>
    </Item>
  );
});
