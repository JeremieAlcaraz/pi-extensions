import { getAgentDir, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { ExtensionManager } from './model.ts';
import { ExtensionsPanel, type PanelResult } from './panel.ts';

export default function extensionsManager(pi: ExtensionAPI) {
  pi.registerCommand('extensions', {
    description: 'Gérer les extensions Pi : recherche fuzzy, activation et désactivation dans un panneau',
    handler: async (args, ctx) => {
      if (ctx.mode !== 'tui' || !ctx.hasUI) {
        ctx.ui.notify('Le panneau /extensions est disponible dans la TUI de Pi.', 'warning'); return;
      }
      let reloadStarted = false;
      try {
        const manager = new ExtensionManager(ctx.cwd, getAgentDir(), ctx.isProjectTrusted());
        const rows = await manager.list();
        const result = await ctx.ui.custom<PanelResult | null>((tui, theme, _keys, done) =>
          new ExtensionsPanel(rows, theme, done, args.trim(), () => tui.terminal.rows),
          { overlay: true, overlayOptions: { anchor: 'center', width: '90%', maxHeight: '95%' } });
        if (!result?.reload) return;
        // Keep the running agent/queued work intact. The panel remains useful for inspection.
        if (!ctx.isIdle() || ctx.hasPendingMessages()) {
          ctx.ui.notify('Pi travaille encore. Aucun changement enregistré ni rechargement lancé ; réessaie quand il est au repos.', 'warning'); return;
        }
        const changes = result.changes;
        await manager.apply(changes);
        ctx.ui.notify(changes.length ? `${changes.length} changement(s) enregistré(s). Rechargement de Pi…` : 'Rechargement de Pi…', 'info');
        reloadStarted = true;
        await ctx.reload();
        // The previous extension runtime/context is invalid after reload.
        return;
      } catch (error) {
        // A reload failure can leave the old runtime invalid; console is safe in either generation.
        const message = error instanceof Error ? error.message : String(error);
        if (!reloadStarted) ctx.ui.notify(message, 'error');
        else console.error('[pi-extensions-manager] Réglages enregistrés, mais rechargement incomplet :', message);
      }
    },
  });
}
