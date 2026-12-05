import { formatMessage } from "../i18n";
import type { Translations } from "../i18n/en";
import { refreshBothPanes } from "../lib/fileActions";
import { api } from "../lib/tauri";
import type {
  PluginActionContext,
  PluginRecord,
  ResolvedPluginAction,
} from "./types";
import { pluginWorkerHost } from "./workerHost";

export async function runResolvedPluginAction(
  item: ResolvedPluginAction,
  pluginRecord: PluginRecord | undefined,
  actionCtx: PluginActionContext,
  t: Translations,
  showToast: (text: string, kind?: "info" | "error") => void
): Promise<void> {
  try {
    if (!item.action.command && pluginRecord?.kind === "script") {
      const res = await pluginWorkerHost.invokeAction(
        pluginRecord,
        item.action.id,
        actionCtx
      );
      if (res?.message) {
        showToast(res.message);
      }
      if (res?.refresh) {
        await refreshBothPanes();
      }
      return;
    }

    const res = await api.executePluginAction(
      item.pluginId,
      item.action.id,
      actionCtx
    );
    if (res.timedOut) {
      showToast(t.plugins.actionTimedOut, "error");
    } else if (res.exitCode !== null && res.exitCode !== 0) {
      const detail = res.stderr.trim() || String(res.exitCode);
      showToast(
        formatMessage(t.plugins.actionFailed, { error: detail }),
        "error"
      );
    }
    await refreshBothPanes();
  } catch (err) {
    showToast(String(err), "error");
  }
}
