// Background work the thread waits on reads as a small turning clock with calm, quiet actions,
// in ThoughtLine's family. Everything else is upstream's ThreadActivityBanners, which the app
// loads this file in place of (see ../swap.vite.ts).
import { presentPendingBackgroundWork } from "@t3tools/client-runtime/state/thread-execution";

import { m } from "~/i18n/messages";
import * as Upstream from "../../chat/ThreadActivityBanners";
import { WaitingClock } from "../WaitingClock";

export * from "../../chat/ThreadActivityBanners";

// Details and Stop as quiet text that lights up on hover, like the line's other ink.
// Details and Stop as quiet text that lights up on hover, like the line's other ink. Details is a
// dialog trigger, which replaces InlineButton's data-slot, so this targets the buttons themselves.
const quietActionsClassName =
  "contents [&_button]:font-normal [&_button]:text-muted-foreground [&_button]:no-underline [&_button]:transition-colors [&_button:hover]:text-foreground [&_button:focus-visible]:text-foreground";

export function backgroundWorkNowItem(
  input: Parameters<typeof Upstream.backgroundWorkNowItem>[0],
  resolve = m,
): ReturnType<typeof Upstream.backgroundWorkNowItem> {
  const item = Upstream.backgroundWorkNowItem(input, resolve);
  if (item === null) return null;
  const waiting = presentPendingBackgroundWork(input.tasks, resolve)?.waiting === true;
  return {
    ...item,
    icon: waiting ? <WaitingClock /> : item.icon,
    actions: item.actions ? <span className={quietActionsClassName}>{item.actions}</span> : null,
  };
}
