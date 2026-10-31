import { Input, matchesKey, truncateToWidth, visibleWidth, type Component } from '@earendil-works/pi-tui';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { searchRows, type Row, type Change } from './model.ts';

const safe = (text: string) => text.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
export type PanelResult = { changes: Change[]; reload: boolean };
export class ExtensionsPanel implements Component {
  private input = new Input();
  private selected = 0;
  private filter: 'all' | 'on' | 'off' = 'all';
  private pending = new Map<string, boolean>();
  private focusedValue = false;
  private maxRows = 12;
  get focused() { return this.focusedValue; }
  set focused(value: boolean) { this.focusedValue = value; this.input.focused = value; }
  constructor(private rows: Row[], private theme: Theme, private done: (result: PanelResult | null) => void, query = '', private height = () => 30) {
    this.input.setValue(query); this.focused = true;
  }
  private enabled(row: Row) { return this.pending.get(row.path) ?? row.enabled; }
  private hits() { return searchRows(this.rows, this.input.getValue()).filter(row => this.filter === 'all' || this.enabled(row) === (this.filter === 'on')); }
  invalidate() { this.input.invalidate(); }
  handleInput(data: string) {
    const hits = this.hits();
    if (matchesKey(data, 'escape') || matchesKey(data, 'ctrl+c')) { this.done(null); return; }
    // Uppercase R is a deliberate shortcut; lowercase r remains searchable.
    if (data === 'R' || matchesKey(data, 'shift+r') || matchesKey(data, 'enter')) {
      const changes = [...this.pending].map(([path, enabled]) => ({ path, enabled }));
      this.done({ changes, reload: data === 'R' || matchesKey(data, 'shift+r') || changes.length > 0 }); return;
    }
    if (matchesKey(data, 'tab')) { this.filter = this.filter === 'all' ? 'on' : this.filter === 'on' ? 'off' : 'all'; this.selected = 0; return; }
    if (matchesKey(data, 'up')) { this.selected = Math.max(0, this.selected - 1); return; }
    if (matchesKey(data, 'down')) { this.selected = Math.min(Math.max(0, hits.length - 1), this.selected + 1); return; }
    if (matchesKey(data, 'pageUp')) { this.selected = Math.max(0, this.selected - this.maxRows); return; }
    if (matchesKey(data, 'pageDown')) { this.selected = Math.min(Math.max(0, hits.length - 1), this.selected + this.maxRows); return; }
    if (data === ' ') {
      const row = hits[this.selected];
      if (row) {
        const next = !this.enabled(row);
        next === row.enabled ? this.pending.delete(row.path) : this.pending.set(row.path, next);
        this.selected = Math.min(this.selected, Math.max(0, this.hits().length - 1));
      }
      return;
    }
    this.input.handleInput(data); this.selected = 0;
  }
  render(width: number): string[] {
    const inner = Math.max(1, width - 4), hits = this.hits();
    this.maxRows = Math.max(1, Math.min(12, this.height() - 13));
    this.selected = Math.min(this.selected, Math.max(0, hits.length - 1));
    const active = this.rows.filter(row => this.enabled(row)).length;
    const label = this.filter === 'all' ? 'Toutes' : this.filter === 'on' ? 'Activées' : 'Désactivées';
    const lines = [this.theme.bold('Extensions Pi'), this.theme.fg('muted', `${active} activées · ${this.rows.length - active} désactivées · ${label}`),
      ...this.input.render(inner), ''];
    const start = Math.max(0, Math.min(this.selected - Math.floor(this.maxRows / 2), hits.length - this.maxRows));
    if (!hits.length) lines.push(this.theme.fg('muted', 'Aucune extension correspondante'));
    for (let i = start; i < Math.min(hits.length, start + this.maxRows); i++) {
      const row = hits[i], on = this.enabled(row), changed = this.pending.has(row.path);
      const scope = row.metadata.scope === 'project' ? 'projet' : 'global';
      const mark = this.theme.fg(on ? 'success' : 'dim', on ? '[x]' : '[ ]');
      const prefix = `${i === this.selected ? '›' : ' '} ${mark} `;
      const name = truncateToWidth(`${safe(row.name)}${changed ? ' *' : ''}`, Math.max(1, inner - visibleWidth(prefix) - scope.length - 2));
      const padding = Math.max(2, inner - visibleWidth(prefix) - visibleWidth(name) - scope.length);
      let text = `${prefix}${name}${' '.repeat(padding)}${this.theme.fg('muted', scope)}`;
      if (i === this.selected) text = this.theme.bold(text);
      lines.push(text);
    }
    const row = hits[this.selected];
    lines.push('', this.theme.fg('dim', row ? safe(row.path) : ''), this.theme.fg('muted', `${hits.length} résultats · ${this.pending.size} changement(s) en attente`),
      this.theme.fg('muted', '[x] activation configurée · * bascule en attente'),
      this.theme.fg('muted', '↑↓ naviguer · Espace basculer · Tab filtrer'),
      `${this.theme.fg('accent', this.theme.bold('[ R ] Recharger Pi'))} · ${this.theme.fg('muted', 'Entrée appliquer · Échap fermer / annuler')}`);
    const border = this.theme.fg('border', '─'.repeat(Math.max(0, width - 2)));
    return [`┌${border}┐`, ...lines.map(line => {
      const content = truncateToWidth(line, inner);
      return `│ ${content}${' '.repeat(Math.max(0, inner - visibleWidth(content)))} │`;
    }), `└${border}┘`];
  }
}
