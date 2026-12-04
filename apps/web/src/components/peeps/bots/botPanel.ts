import * as Schema from "effect/Schema";

import { useLocalStorage } from "~/hooks/useLocalStorage";

/** The panel beside a bot's chat: closed until the viewer opens it, then as they left it. */
export const useBotPanelOpen = () => useLocalStorage("peeps:bot-panel-open", false, Schema.Boolean);
