import { msg, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import {
  Dialog,
  DialogAction,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";

import type { PeepsDesktopBridge } from "./peepsDesktop";

const COPY = {
  title: msg("Keep your bots running after you close this window?"),
  keeps: msg(
    "If you keep them running, they go on with their schedules and messages. You'll find T3 Code next to the clock, maybe under the small ^ arrow.",
  ),
  needs: msg(
    "The computer must stay on and you signed in. T3 Code does not wake a sleeping computer. You can change this later in Settings.",
  ),
  signIn: msg("Start T3 Code when I sign in to Windows"),
  keep: msg("Keep bots running"),
  close: msg("Close and stop bots"),
} as const;

/** Shows the question of the desktop app's first close. Nothing in a browser. */
export function CloseQuestion() {
  const bridge = window.peepsDesktop;
  return bridge === undefined ? null : <CloseQuestionDialog bridge={bridge} />;
}

function CloseQuestionDialog({ bridge }: { readonly bridge: PeepsDesktopBridge }) {
  const m = useMessages();
  const [question, setQuestion] = useState({ open: false, offered: false, signIn: false });
  const { open, offered, signIn } = question;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the desktop app asks when the window is closed
  useEffect(
    () =>
      bridge.onCloseQuestion((asked) =>
        setQuestion((before) =>
          asked === null
            ? { ...before, open: false }
            : {
                open: true,
                offered: asked.startAtSignIn !== null,
                // Asked again while it is open, the owner's tick stays.
                signIn: before.open ? before.signIn : asked.startAtSignIn === true,
              },
        ),
      ),
    [bridge],
  );

  const answer = (choice: "keep" | "close" | "cancel") => {
    setQuestion((before) => ({ ...before, open: false }));
    void bridge.answerCloseQuestion(choice, signIn);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) answer("cancel");
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{m(COPY.title)}</DialogTitle>
          <DialogDescription className="space-y-3" render={<div />}>
            <p>{m(COPY.keeps)}</p>
            <p>{m(COPY.needs)}</p>
          </DialogDescription>
        </DialogHeader>
        {offered ? (
          <DialogPanel>
            <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={signIn}
                onCheckedChange={(next) =>
                  setQuestion((before) => ({ ...before, signIn: next === true }))
                }
              />
              {m(COPY.signIn)}
            </label>
          </DialogPanel>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => answer("close")}>
            {m(COPY.close)}
          </Button>
          <DialogAction onClick={() => answer("keep")}>{m(COPY.keep)}</DialogAction>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
