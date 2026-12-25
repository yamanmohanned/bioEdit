import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  closeTab, doRedo, doUndo, togglePinRow, toggleFeatureTrack, isBlock, moveTab, openCase, openPanel, locateOriginal, pickAndPreview, previewGrants, restoreBackup, openSample, startTour, rowViewOf, selectionRows, setMode, setReference, setZoom, store, stepMark,
  stopJob, switchTab, toggleMarks, togglePinTab, updateSettings, useStore,
} from '../store';
import type { Session, Settings } from '../store';
import { bridge } from '../api';
import { Name } from './Name';
import { Icon } from './Icons';
import { BrandMark } from './Brand';
import type { IconName } from './Icons';
import { displayName, distinctLabels } from '../alias';
import { useRemWidth } from '../hooks';
import { MODE_LABEL, editChip, type EditorMode } from '../quick-logic';

// ---------------------------------------------------------------- menus

/**
 * A button that opens a menu below it. The menu is placed from the button's position and kept inside the window, closes on
 * Escape or a click elsewhere, and hands focus back to the button.
 */
function MenuButton({ icon, label, labelClass, ariaLabel, testid, panelTestid, className, children, chevron = true, pressed }: {
  icon?: IconName; label?: string; labelClass?: string; ariaLabel?: string; testid: string; panelTestid?: string; className?: string; chevron?: boolean; pressed?: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; maxH: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = () => { setOpen(false); btn.current?.focus(); };
  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const width = Math.min(menu.current?.offsetWidth ?? 320, window.innerWidth - 16);
    setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), maxH: window.innerHeight - r.bottom - 12 });
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const down = (e: MouseEvent) => { if (menu.current && !menu.current.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key, true);
    menu.current?.querySelector<HTMLElement>('select, input, button')?.focus();
    return () => { window.removeEventListener('mousedown', down); window.removeEventListener('keydown', key, true); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pos !== null]);
  return (
    <>
      <button
        ref={btn} type="button" className={`tb ${className ?? ''}`} aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel ?? label}
        {...(pressed !== undefined ? { 'aria-pressed': pressed } : {})} onClick={() => { setPos(null); setOpen(!open); }} data-testid={testid} title={ariaLabel ?? label}
      >
        {icon && <Icon name={icon} />}
        {label && <span className={`lbl${labelClass ? ` ${labelClass}` : ''}`}>{label}</span>}
        {chevron && <Icon name="chevronDown" size={12} />}
      </button>
      {open && (
        <div
          ref={menu} className="menu" role="dialog" aria-label={ariaLabel ?? label} data-testid={panelTestid}
          style={pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxH } : { top: 0, left: 0, visibility: 'hidden' }}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </>
  );
}

function MenuItem({ icon, children, onClick, disabled, testid, pressed, hint }: { icon?: IconName; children: ReactNode; onClick: () => void; disabled?: boolean; testid?: string; pressed?: boolean; hint?: string }) {
  // a command that cannot run always says why; with no more specific reason given, it is because no case is open
  const why = hint ?? 'Open a case first';
  return (
    <button type="button" className="mi" onClick={onClick} disabled={disabled} data-testid={testid} {...(pressed !== undefined ? { 'aria-pressed': pressed } : {})} title={disabled ? why : undefined}>
      {icon ? <Icon name={icon} /> : <span className="icon" />}
      <span className="mi-text">{children}</span>
      {disabled ? <span className="sub">{why}</span> : null}
    </button>
  );
}

// ---------------------------------------------------------------- document tabs

/** One row for the open cases: pinned tabs first, the active tab always in view, a searchable list of all tabs. */
export function TabStrip() {
  const tabs = useStore((x) => x.tabs);
  const active = useStore((x) => x.active);
  const sessions = useStore((x) => x.sessions);
  const pinned = useStore((x) => x.pinnedTabs);
  const [drag, setDrag] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const labels = distinctLabels(tabs.flatMap((id) => (sessions[id] ? [{ id, name: sessions[id].summary.alias }] : [])));
  useEffect(() => {
    strip.current?.querySelector<HTMLElement>('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, tabs.length]);
  const onKey = (e: React.KeyboardEvent, id: string, i: number) => {
    if (e.ctrlKey && e.shiftKey && (e.key === 'PageUp' || e.key === 'PageDown')) { e.preventDefault(); moveTab(id, i + (e.key === 'PageUp' ? -1 : 1)); return; }
    const go = (to: number) => { const t = tabs[(to + tabs.length) % tabs.length]; if (t) { switchTab(t); requestAnimationFrame(() => strip.current?.querySelector<HTMLElement>(`[data-tab="${t}"]`)?.focus()); } };
    if (e.key === 'ArrowRight') { e.preventDefault(); go(i + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(tabs.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTab(id); }
    else if (e.key === 'Delete') { e.preventDefault(); void closeTab(id); }
  };
  return (
    <div className="tabstrip" data-testid="tab-strip">
      <button type="button" className="brand" onClick={() => openPanel('about')} title="About Sequence Studio" aria-label="About Sequence Studio" data-testid="brand"><BrandMark size={22} /><span>Sequence Studio</span></button>
      <div className="tabs" role="tablist" aria-label="Open cases" ref={strip}>
        {tabs.map((id, i) => {
          const t = sessions[id];
          if (!t) return null;
          const isPinned = pinned.includes(id);
          const label = labels.get(id) ?? '';
          const hasDraft = !!t.draft && (t.draft.text.length > 0 || t.draft.mode === 'rename');
          const failed = t.summary.saveStatus === 'save-failed' || t.status === 'Save failed';
          const saving = t.status === 'Saving…';
          return (
            <div
              key={id} className={`tab${isPinned ? ' pinned' : ''}${drag === id ? ' dragging' : ''}`} role="tab" aria-selected={id === active} tabIndex={id === active ? 0 : -1}
              data-testid="tab" data-tab={id} title={`${label}\nRevision ${t.summary.revisionNumber}${hasDraft ? '\nUnfinished edit' : ''}${failed ? '\nSave failed' : ''}`}
              draggable onDragStart={(e) => { setDrag(id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id); }}
              onDragOver={(e) => { if (drag) e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); if (drag && drag !== id) moveTab(drag, i); setDrag(null); }}
              onDragEnd={() => setDrag(null)}
              onClick={() => switchTab(id)} onKeyDown={(e) => onKey(e, id, i)}
              onAuxClick={(e) => { if (e.button === 1) void closeTab(id); }}
            >
              {isPinned && <Icon name="pin" size={13} />}
              <span className="tab-name" aria-label={describedLabel(t.summary.alias, label)}><Name text={t.summary.alias} />{label !== displayName(t.summary.alias) ? <span className="sub"> {label.slice(displayName(t.summary.alias).length)}</span> : null}</span>
              {hasDraft && <span className="tab-state draft" title="Unfinished edit" role="img" aria-label="Unfinished edit">●</span>}
              {saving && <span className="tab-state" role="img" aria-label="Saving">…</span>}
              {failed && <span className="tab-state bad" title="Save failed" role="img" aria-label="Save failed"><Icon name="warn" size={13} /></span>}
              <button type="button" className="tab-act" tabIndex={-1} aria-label={isPinned ? `Unpin ${label}` : `Pin ${label}`} title={isPinned ? 'Unpin tab' : 'Pin tab'} onClick={(e) => { e.stopPropagation(); togglePinTab(id); }} data-testid="tab-pin"><Icon name="pin" size={13} /></button>
              {!isPinned && <button type="button" className="tab-act" tabIndex={-1} aria-label={`Close ${label}`} title="Close tab (Ctrl+W)" onClick={(e) => { e.stopPropagation(); void closeTab(id); }} data-testid="tab-close"><Icon name="close" size={13} /></button>}
            </div>
          );
        })}
      </div>
      {tabs.length > 0 && <TabList labels={labels} />}
    </div>
  );
}

function describedLabel(alias: string, label: string): string {
  return displayName(alias) !== alias ? `${label} (English alias for a name in another script)` : label;
}

/** Every open tab in one searchable list, for when there are more than fit in the row. */
function TabList({ labels }: { labels: Map<string, string> }) {
  const tabs = useStore((x) => x.tabs);
  const [q, setQ] = useState('');
  return (
    <MenuButton icon="chevronDown" ariaLabel={`All tabs (${tabs.length})`} testid="tab-list" panelTestid="tab-list-panel" chevron={false} className="quiet">
      {(close) => {
        const items = tabs.filter((id) => (labels.get(id) ?? '').toLowerCase().includes(q.trim().toLowerCase()));
        return (
          <div className="tablist">
            <label className="sr" htmlFor="tab-search">Search open tabs</label>
            <input
              id="tab-search" type="search" placeholder="Search open tabs" value={q} onChange={(e) => setQ(e.target.value)} data-testid="tab-search"
              onKeyDown={(e) => { if (e.key === 'Enter' && items[0]) { switchTab(items[0]); close(); } }}
            />
            <ul>
              {items.map((id) => (
                <li key={id}><button type="button" aria-current={id === store.state.active} onClick={() => { switchTab(id); close(); }}>{labels.get(id)}</button></li>
              ))}
              {items.length === 0 && <li className="sub">No open tab matches.</li>}
            </ul>
          </div>
        );
      }}
    </MenuButton>
  );
}

// ---------------------------------------------------------------- toolbar

const need = (s: Session | null, text: string): string => (s ? text : `${text} (open a case first)`);

/** `hide` is the toolbar tier from which the whole group moves into the More menu. */
function Group({ label, children, hide }: { label: string; children: ReactNode; hide?: 1 | 2 | 3 }) {
  return <div className={`tb-group${hide ? ` hide-${hide}` : ''}`} role="group" aria-label={label}>{children}</div>;
}

/**
 * Commands in groups: Open and Export, Undo and Redo, Find and Replace, Gap tools, Compare and Review, then Zoom and View.
 * The container is measured in text-size units, so at larger text the less important groups move into the More menu instead
 * of the labels shrinking.
 */
export function Toolbar({ s, onCommand }: { s: Session | null; onCommand: (id: string) => void }) {
  const panel = useStore((x) => x.panel);
  const pending = s ? s.review.filter((r) => r.status === 'pending').length : 0;
  const hasSel = !!s?.sel;
  const marksOn = s?.showMarks ?? false;
  const bar = useRef<HTMLElement>(null);
  const width = useRemWidth(bar);
  // Tiers, in text-size units: 0 everything, 1 deletion-mark buttons move to More, 2 gap, compare and review move too, 3 only icons.
  const tier = width >= 84 ? 0 : width >= 70 ? 1 : width >= 54 ? 2 : 3;
  return (
    <header className="toolbar" ref={bar} data-tier={tier} data-testid="top-strip" role="toolbar" aria-label="Commands">
      <Group label="Open and export">
        <button type="button" className="tb primary-ish" onClick={() => void pickAndPreview()} data-testid="open-file" title="Open files (Ctrl+O)"><Icon name="open" /><span className="lbl">Open</span></button>
        <button type="button" className="tb" disabled={!s} onClick={() => onCommand('export')} data-testid="open-export" aria-label="Export" title={need(s, 'Export a checked copy (Ctrl+E)')}><Icon name="export" /><span className="lbl hide-3">Export</span></button>
        <MenuButton icon="more" ariaLabel="More ways to export" testid="export-menu" panelTestid="export-menu-panel" chevron={false} className="quiet tb-narrow-ok">
          {(close) => (
            <>
              <MenuItem icon="export" disabled={!s} onClick={() => { close(); onCommand('export'); }}>Aligned FASTA</MenuItem>
              <MenuItem icon="export" disabled={!s?.summary.aligned} hint={s && !s.summary.aligned ? 'Needs an aligned case' : undefined} onClick={() => { close(); onCommand('export-clustal'); }}>Clustal alignment</MenuItem>
              <MenuItem icon="export" disabled={!s?.summary.aligned} hint={s && !s.summary.aligned ? 'Needs an aligned case' : undefined} onClick={() => { close(); onCommand('export-phylip'); }}>PHYLIP alignment</MenuItem>
              <MenuItem icon="export" disabled={!s?.summary.aligned} hint={s && !s.summary.aligned ? 'Needs an aligned case' : undefined} onClick={() => { close(); onCommand('export-nexus'); }}>NEXUS matrix</MenuItem>
              <MenuItem icon="export" disabled={!s?.summary.aligned} hint={s && !s.summary.aligned ? 'Needs an aligned case' : undefined} onClick={() => { close(); onCommand('export-stockholm'); }}>Stockholm alignment</MenuItem>
              <MenuItem icon="export" disabled={!s?.summary.aligned} hint={s && !s.summary.aligned ? 'Needs an aligned case' : undefined} onClick={() => { close(); onCommand('export-msf'); }}>GCG MSF alignment</MenuItem>
              <MenuItem icon="export" disabled={!s || (s.summary.alphabet !== 'dna' && s.summary.alphabet !== 'protein')} hint={s && s.summary.alphabet !== 'dna' && s.summary.alphabet !== 'protein' ? 'Needs a DNA or protein case' : undefined} testid="export-genbank" onClick={() => { close(); onCommand('export-genbank'); }}>GenBank flat file, with features</MenuItem>
              <MenuItem icon="export" disabled={!s || s.summary.alphabet !== 'dna'} hint={s && s.summary.alphabet !== 'dna' ? 'Needs a DNA case' : undefined} testid="export-embl" onClick={() => { close(); onCommand('export-embl'); }}>EMBL flat file, with features</MenuItem>
              <MenuItem icon="export" disabled={!s || s.summary.alphabet === 'protein'} hint={s && s.summary.alphabet === 'protein' ? 'Needs a nucleotide case' : undefined} testid="export-gff3" onClick={() => { close(); onCommand('export-gff3'); }}>GFF3 file, with features and sequences</MenuItem>
              <MenuItem icon="export" disabled={!s || s.summary.alphabet === 'protein'} hint={s && s.summary.alphabet === 'protein' ? 'Needs a nucleotide case' : undefined} testid="export-gff3-features" onClick={() => { close(); onCommand('export-gff3-features'); }}>GFF3 annotation only, no sequences</MenuItem>
              <MenuItem icon="export" disabled={!s?.summary.quality} hint={s && !s.summary.quality ? 'Needs a case opened from FASTQ reads or from the base calls of a trace file' : undefined} testid="export-fastq" onClick={() => { close(); onCommand('export-fastq'); }}>FASTQ reads, with quality</MenuItem>
              <MenuItem icon="copy" disabled={!s} onClick={() => { close(); onCommand('export-original'); }}>Copy of the original file</MenuItem>
              <MenuItem icon="text" disabled={!s} onClick={() => { close(); onCommand('export-report'); }}>Change report (no symbols, no names)</MenuItem>
              <MenuItem icon="text" disabled={!s} onClick={() => { close(); onCommand('export-report-full'); }}>Change report with symbols and names</MenuItem>
              <MenuItem icon="text" disabled={!s} testid="export-report-case" onClick={() => { close(); onCommand('report'); }}>Report of the case (HTML or CSV)…</MenuItem>
            </>
          )}
        </MenuButton>
      </Group>
      <Group label="Undo and redo">
        <button type="button" className="tb quiet" disabled={!s?.summary.canUndo} onClick={() => s && void doUndo(s.caseId)} data-testid="undo" title={need(s, 'Undo (Ctrl+Z)')} aria-label="Undo"><Icon name="undo" /></button>
        <button type="button" className="tb quiet" disabled={!s?.summary.canRedo} onClick={() => s && void doRedo(s.caseId)} data-testid="redo" title={need(s, 'Redo (Ctrl+Y)')} aria-label="Redo"><Icon name="redo" /></button>
        <button type="button" className="tb quiet" disabled={!s} aria-pressed={panel === 'history'} onClick={() => onCommand('history')} data-testid="open-history" title={need(s, 'History (Ctrl+H)')} aria-label="History"><Icon name="history" /></button>
      </Group>
      <Group label="Find and replace">
        <button type="button" className="tb" disabled={!s} aria-pressed={panel === 'search'} onClick={() => onCommand('search')} data-testid="open-search" title={need(s, 'Find (Ctrl+F)')}><Icon name="find" /><span className="lbl">Find</span></button>
        <button type="button" className="tb" disabled={!s} onClick={() => onCommand('replace')} data-testid="open-replace" aria-label="Replace" title={need(s, 'Find and replace (Ctrl+Alt+H)')}><Icon name="replace" /><span className="lbl hide-3">Replace</span></button>
      </Group>
      <Group label="Gap tools" hide={2}>
        <MenuButton icon="gaps" label="Gaps" testid="gaps-menu" panelTestid="gaps-menu-panel" className="tb-gaps">
          {(close) => (
            <>
              <MenuItem icon="find" disabled={!s} onClick={() => { close(); onCommand('gaps-find'); }}>Find all gaps</MenuItem>
              <MenuItem icon="gaps" disabled={!s || !s.summary.aligned} hint={s && !s.summary.aligned ? 'Needs an aligned case' : undefined} onClick={() => { close(); onCommand('gaps-remove-columns'); }}>Remove all-gap columns…</MenuItem>
              <MenuItem icon="copy" disabled={!s} onClick={() => { close(); onCommand('gaps-copy'); }}>Make an unaligned copy without gaps…</MenuItem>
              <MenuItem icon="edit" disabled={!hasSel} hint={!hasSel ? 'Select a cell first' : undefined} onClick={() => { close(); onCommand('insert-gaps'); }} testid="insert-gaps">Insert gaps at the selection (every selected row)…</MenuItem>
              <MenuItem icon="edit" disabled={!hasSel || !s?.summary.aligned} hint={!hasSel ? 'Select a cell first' : !s?.summary.aligned ? 'Needs an alignment' : undefined} onClick={() => { close(); onCommand('close-gaps'); }} testid="close-gaps">Close the gaps under the selection…</MenuItem>
            </>
          )}
        </MenuButton>
      </Group>
      <Group label="Compare and review" hide={2}>
        <button type="button" className="tb" disabled={!s} aria-pressed={panel === 'review'} onClick={() => onCommand('changes')} data-testid="open-compare" aria-label="Compare with the original" title={need(s, 'Compare with the original')}><Icon name="compare" /><span className="lbl hide-1">Compare</span></button>
        <button type="button" className="tb" disabled={!s} onClick={() => onCommand('next-review')} data-testid="next-review" aria-label={`Next place to review${pending ? `, ${pending} pending` : ''}`} title={need(s, 'Next place to review (F8)')}><Icon name="review" /><span className="lbl hide-1">Review{pending ? ` · ${pending}` : ''}</span></button>
      </Group>
      <Group label="Analysis" hide={2}>
        <button type="button" className="tb" disabled={!s} aria-pressed={panel === 'analysis'} onClick={() => onCommand('analysis')} data-testid="open-analysis" aria-label="Analyse and align" title={need(s, 'Analyse this case, or align its records into a new case')}><Icon name="compare" /><span className="lbl hide-1">Analyse</span></button>
      </Group>
      <Group label="Deletion marks" hide={1}>
        <button type="button" className="tb quiet" disabled={!s} aria-pressed={marksOn} onClick={() => s && toggleMarks(s.caseId)} data-testid="toggle-marks" title={need(s, 'Show deletion marks (Ctrl+Alt+M)')} aria-label="Show deletion marks"><Icon name={marksOn ? 'marks' : 'eyeOff'} /></button>
        <button type="button" className="tb quiet" disabled={!s} onClick={() => s && void stepMark(s.caseId, 'previous')} data-testid="prev-mark" title={need(s, 'Previous deletion mark (Alt+Up)')} aria-label="Previous deletion mark"><Icon name="chevronLeft" /></button>
        <button type="button" className="tb quiet" disabled={!s} onClick={() => s && void stepMark(s.caseId, 'next')} data-testid="next-mark" title={need(s, 'Next deletion mark (Alt+Down)')} aria-label="Next deletion mark"><Icon name="chevronRight" /></button>
      </Group>
      <span className="spacer" />
      <Group label="Zoom">
        <button type="button" className="tb quiet" disabled={!s} onClick={() => s && setZoom(s.caseId, s.zoom / 1.1)} data-testid="zoom-out" title={need(s, 'Zoom out (Ctrl+-)')} aria-label="Zoom out"><Icon name="zoomOut" /></button>
        <button type="button" className="tb quiet zoom-value hide-3" disabled={!s} onClick={() => s && setZoom(s.caseId, 1)} data-testid="zoom-reset" title={need(s, 'Zoom to 100% (Ctrl+0)')} aria-label={`Zoom ${Math.round((s?.zoom ?? 1) * 100)} percent. Activate to reset.`}>{Math.round((s?.zoom ?? 1) * 100)}%</button>
        <button type="button" className="tb quiet" disabled={!s} onClick={() => s && setZoom(s.caseId, s.zoom * 1.1)} data-testid="zoom-in" title={need(s, 'Zoom in (Ctrl+=)')} aria-label="Zoom in"><Icon name="zoomIn" /></button>
      </Group>
      <Group label="View and settings">
        {s && (
          <MenuButton icon="view" label="View" labelClass="hide-3" testid="view-menu" panelTestid="view-panel">
            {(close) => <ViewMenuBody s={s} onCommand={(id) => { close(); onCommand(id); }} />}
          </MenuButton>
        )}
        <MenuButton icon="more" ariaLabel="More commands" testid="more-menu" panelTestid="more-panel" chevron={false} className="quiet">
          {(close) => (
            <>
              <div className="more-1">
                <MenuItem icon="marks" disabled={!s} pressed={marksOn} onClick={() => { close(); if (s) toggleMarks(s.caseId); }}>Show deletion marks</MenuItem>
                <MenuItem icon="chevronLeft" disabled={!s} onClick={() => { close(); if (s) void stepMark(s.caseId, 'previous'); }}>Previous deletion mark</MenuItem>
                <MenuItem icon="chevronRight" disabled={!s} onClick={() => { close(); if (s) void stepMark(s.caseId, 'next'); }}>Next deletion mark</MenuItem>
              </div>
              <div className="more-2">
                <MenuItem icon="find" disabled={!s} onClick={() => { close(); onCommand('gaps-find'); }}>Find all gaps</MenuItem>
                <MenuItem icon="gaps" disabled={!s || !s.summary.aligned} hint={s && !s.summary.aligned ? 'Needs an aligned case' : undefined} onClick={() => { close(); onCommand('gaps-remove-columns'); }}>Remove all-gap columns…</MenuItem>
                <MenuItem icon="copy" disabled={!s} onClick={() => { close(); onCommand('gaps-copy'); }}>Make an unaligned copy…</MenuItem>
                <MenuItem icon="compare" disabled={!s} onClick={() => { close(); onCommand('changes'); }}>Compare with the original</MenuItem>
                <MenuItem icon="review" disabled={!s} onClick={() => { close(); onCommand('next-review'); }}>Next place to review</MenuItem>
              </div>
              <MenuItem icon="compare" disabled={!s} onClick={() => { close(); onCommand('analysis'); }}>Analyse and align…</MenuItem>
              <MenuItem icon="edit" disabled={!s} onClick={() => { close(); onCommand('rename-case'); }}>Rename this case…</MenuItem>
              <MenuItem icon="edit" disabled={!hasSel} hint={!hasSel ? 'Select a cell first' : undefined} onClick={() => { close(); onCommand('move-row'); }}>Move the selected record to another row…</MenuItem>
              <MenuItem icon="bookmark" disabled={!s} onClick={() => { close(); onCommand('bookmarks'); }}>Bookmarks</MenuItem>
              <MenuItem icon="text" disabled={!s} onClick={() => { close(); onCommand('features'); }}>Annotated features</MenuItem>
              <MenuItem icon="edit" disabled={!s} testid="add-feature" onClick={() => { close(); onCommand('add-feature'); }}>Add a feature at the selection…</MenuItem>
              <MenuItem icon="edit" disabled={!hasSel} hint={!hasSel ? 'Select a cell first' : undefined} testid="edit-feature" onClick={() => { close(); onCommand('edit-feature'); }}>Edit the feature at the selection…</MenuItem>
              <MenuItem icon="text" disabled={!s || s.summary.alphabet === 'unknown'} hint={s && s.summary.alphabet === 'unknown' ? 'Needs a DNA, RNA or protein case' : undefined} onClick={() => { close(); onCommand('residue-groups'); }}>Residue groups</MenuItem>
              <MenuItem icon="text" disabled={!s} onClick={() => { close(); onCommand('text'); }}>Plain text view</MenuItem>
              <MenuItem icon="find" testid="projects-open" onClick={() => { close(); onCommand('projects'); }}>Projects and saved filters…</MenuItem>
              <MenuItem icon="find" onClick={() => { close(); onCommand('commands'); }}>Command search</MenuItem>
              <MenuItem icon="keyboard" onClick={() => { close(); onCommand('help'); }}>Keyboard shortcuts</MenuItem>
              <MenuItem icon="find" testid="bioedit-map-open" onClick={() => { close(); onCommand('bioedit-map'); }}>Coming from BioEdit…</MenuItem>
            </>
          )}
        </MenuButton>
        <MenuButton icon="settings" ariaLabel="Settings" testid="settings-menu" panelTestid="settings" chevron={false} className="quiet">
          {() => <SettingsBody />}
        </MenuButton>
      </Group>
    </header>
  );
}

function SettingsBody() {
  const st = useStore((x) => x.settings);
  const set = (p: Partial<Settings>) => updateSettings(p);
  return (
    <>
      <div className="field"><label htmlFor="st-theme">Theme</label>
        <select id="st-theme" value={st.theme} onChange={(e) => set({ theme: e.target.value as Settings['theme'] })}><option value="light">Light</option><option value="dark">Dark</option></select></div>
      <div className="field"><label htmlFor="st-contrast">Contrast</label>
        <select id="st-contrast" value={st.contrast} onChange={(e) => set({ contrast: e.target.value as Settings['contrast'] })}><option value="normal">Normal</option><option value="high">Higher</option></select></div>
      <div className="field"><label htmlFor="st-palette">Symbol colours</label>
        <select id="st-palette" value={st.palette} onChange={(e) => set({ palette: e.target.value as Settings['palette'] })} data-testid="st-palette"><option value="standard">Standard</option><option value="color-blind">Colour-blind safe</option></select></div>
      <div className="field"><label htmlFor="st-text">Text size</label>
        <select id="st-text" value={st.textScale} onChange={(e) => set({ textScale: Number(e.target.value) })}>
          {[1, 1.25, 1.5, 2].map((v) => <option key={v} value={v}>{Math.round(v * 100)}%</option>)}</select></div>
      <div className="field"><label htmlFor="st-density">Row density</label>
        <select id="st-density" value={st.density} onChange={(e) => set({ density: e.target.value as Settings['density'] })}><option value="comfortable">Comfortable</option><option value="compact">Compact</option></select></div>
      <label className="row"><input type="checkbox" checked={st.privacy} onChange={(e) => set({ privacy: e.target.checked })} /> Hide file names in the recent list</label>
      <label className="row"><input type="checkbox" checked={st.autoAdvance} onChange={(e) => set({ autoAdvance: e.target.checked })} /> After a decision, go to the next place</label>
      <div className="sub" style={{ marginTop: '.5rem' }}>Works fully offline. Assistance is off.</div>
    </>
  );
}

function ViewMenuBody({ s, onCommand }: { s: Session; onCommand: (id: string) => void }) {
  const inspectorOpen = useStore((x) => x.inspectorOpen);
  const split = useStore((x) => x.split);
  const panel = useStore((x) => x.panel);
  return (
    <>
      <div className="field"><label htmlFor="v-ref">Reference record</label>
        <select id="v-ref" value={s.referenceId ?? ''} onChange={(e) => void setReference(s.caseId, e.target.value || null)} data-testid="reference-select">
          <option value="">None</option>{s.summary.records.map((r) => <option key={r.id} value={r.id}>{displayName(r.header)}</option>)}</select></div>
      <label className="row"><input type="checkbox" checked={!!s.referenceId && s.pinned.includes(s.referenceId)} disabled={!s.referenceId} onChange={() => s.referenceId && togglePinRow(s.caseId, s.referenceId)} data-testid="pin-reference" /> Keep the reference row above the grid</label>
      <label className="row"><input type="checkbox" checked={s.dim} disabled={!s.referenceId} onChange={(e) => store.patchSession(s.caseId, { dim: e.target.checked })} data-testid="dim-matching" /> Dim symbols that match the reference</label>
      <label className="row"><input type="checkbox" checked={s.pinSource} onChange={(e) => store.patchSession(s.caseId, { pinSource: e.target.checked })} data-testid="pin-source" /> Show the original and the current text of the selected record below the grid</label>
      <label className="row"><input type="checkbox" checked={s.showFeatures} onChange={() => toggleFeatureTrack(s.caseId)} data-testid="view-features" /> Show the feature track above the grid</label>
      <label className="row"><input type="checkbox" checked={split.open} onChange={() => onCommand('toggle-split')} data-testid="view-split" /> Show a second view of the grid below, to compare distant rows (Ctrl+Alt+Y)</label>
      <label className="row"><input type="checkbox" checked={s.showMarks} onChange={() => toggleMarks(s.caseId)} data-testid="view-marks" /> Show deletion marks</label>
      <label className="row"><input type="checkbox" checked={inspectorOpen} onChange={(e) => store.set({ inspectorOpen: e.target.checked })} data-testid="toggle-inspector" /> Show the review pane</label>
      <div className="row" style={{ marginTop: '.5rem' }}>
        <button type="button" onClick={() => onCommand('sort-rows')} disabled={s.summary.records.length < 2} data-testid="open-sort">Sort rows…</button>
        <button type="button" onClick={() => onCommand('pin-row')} disabled={!s.sel} data-testid="pin-selected">Pin or unpin the selected row</button>
        <button type="button" onClick={() => onCommand('filter-rows')} disabled={s.summary.records.length < 2} data-testid="open-filter">Filter rows…</button>
        <button type="button" onClick={() => onCommand('hide-rows')} disabled={!s.sel || s.summary.records.length < 2} data-testid="hide-selected">Hide the selected rows</button>
        <button type="button" onClick={() => onCommand('show-only-rows')} disabled={!s.sel || s.summary.records.length < 2} data-testid="show-only-selected">Show only the selected rows</button>
        <button type="button" onClick={() => onCommand('show-all-rows')} disabled={s.hidden.length === 0} data-testid="show-all-menu">Show all rows</button>
        <button type="button" onClick={() => onCommand('remove-records')} disabled={!s.sel || s.summary.records.length < 2} data-testid="remove-records">Remove the selected records…</button>
        <button type="button" onClick={() => onCommand('show-case-trace')} disabled={!s.summary.quality?.trace} title={s.summary.quality?.trace ? undefined : 'Needs a case opened from the base calls of a trace file'} data-testid="show-case-trace">Show the trace under this read…</button>
        <button type="button" onClick={() => onCommand('quality-trim')} disabled={!s.summary.quality} title={s.summary.quality ? undefined : 'Needs a case opened from FASTQ reads or from the base calls of a trace file'} data-testid="quality-trim">Trim the reads by quality…</button>
        <button type="button" onClick={() => onCommand('quality-remove')} disabled={!s.summary.quality || s.summary.records.length < 2} title={s.summary.quality ? undefined : 'Needs a case opened from FASTQ reads or from the base calls of a trace file'} data-testid="quality-remove">Remove reads by quality, length or N…</button>
        <button type="button" onClick={() => onCommand('residue-groups')} disabled={s.summary.alphabet === 'unknown'} aria-pressed={panel === 'groups'} title={s.summary.alphabet === 'unknown' ? 'Needs a DNA, RNA or protein case' : 'Tint residues by what they have in common (Ctrl+Alt+Q)'} data-testid="open-groups">Residue groups</button>
        <button type="button" onClick={() => onCommand('workflow')} aria-pressed={panel === 'workflow'} data-testid="open-workflow">Guided workflow</button>
        <button type="button" onClick={() => onCommand('run-checks')} data-testid="open-checks">Review places…</button>
        <button type="button" onClick={() => onCommand('bookmarks')}>Bookmarks</button>
        <button type="button" onClick={() => onCommand('changes')}>Changes</button>
        <button type="button" onClick={() => onCommand('text')}>Text view</button>
        <button type="button" onClick={() => onCommand('help')}>Keyboard</button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- notices and status

/** Errors stay here, in the flow of the page, until dismissed. Nothing floats over the sequence or the controls. */
export function NoticeBanner() {
  const toasts = useStore((x) => x.toasts);
  const errors = toasts.filter((t) => t.kind === 'error');
  if (errors.length === 0) return <div className="notices" data-empty="true" data-testid="notices" role="alert" />;
  return (
    <div className="notices" data-testid="notices" role="alert">
      {errors.map((t) => (
        <div key={t.id} className="notice error">
          <Icon name="warn" />
          <span className="notice-text"><strong>{t.message}</strong>{t.action ? <span className="sub"> {t.action}</span> : null}</span>
          <button type="button" className="tb quiet" onClick={() => store.dismiss(t.id)} aria-label="Dismiss this message" title="Dismiss" data-testid="notice-dismiss"><Icon name="close" size={14} /></button>
        </div>
      ))}
    </div>
  );
}

/** Where the person is, how many places match, the zoom, and the save state. Routine notices appear on its left. */
export function ModeSwitch({ s, compact }: { s: Session; compact: boolean }) {
  const modes: { id: EditorMode; hint: string }[] = [
    { id: 'navigation', hint: 'Navigate: moving and selecting. Typing a symbol starts an edit that you confirm.' },
    { id: 'quick', hint: 'Quick edit (Ctrl+Alt+E): a typed symbol replaces the selected symbol at once; Undo takes back one key press. Escape returns to Navigate.' },
    { id: 'review', hint: 'Review (Ctrl+Alt+R): nothing can be edited; visit places with F8 and decide them in the review list.' },
  ];
  if (compact) {
    // In a narrow window the three modes share one button that steps to the next mode.
    const order: EditorMode[] = ['navigation', 'quick', 'review'];
    const next = order[(order.indexOf(s.mode) + 1) % order.length] as EditorMode;
    return (
      <button type="button" className="st-mode st-mode-one on" title={`${modes.find((m) => m.id === s.mode)?.hint ?? ''} Click for ${MODE_LABEL[next]}.`} aria-label={`Editing mode: ${MODE_LABEL[s.mode]}. Activate for ${MODE_LABEL[next]}.`} data-testid="st-mode-cycle" data-mode={s.mode} onClick={() => setMode(s.caseId, next)}>
        {MODE_LABEL[s.mode]}
      </button>
    );
  }
  return (
    <span className="st-modes" role="group" aria-label="Editing mode" data-testid="mode-switch" data-mode={s.mode}>
      {modes.map((m) => (
        <button key={m.id} type="button" className={`st-mode${s.mode === m.id ? ' on' : ''}`} aria-pressed={s.mode === m.id} title={m.hint} data-testid={`st-mode-${m.id}`} onClick={() => setMode(s.caseId, m.id)}>
          {MODE_LABEL[m.id]}
        </button>
      ))}
    </span>
  );
}

export function EditChipView({ s, compact }: { s: Session; compact: boolean }) {
  const c = editChip({ hasDraft: !!s.draft, hasPreview: !!s.preview, quickBusy: s.quickBusy, status: s.status, changed: s.changed });
  // Narrow window: only the state word, and nothing while there is nothing to say.
  if (compact && c.chip === 'ready') return <span className="st-chip-none" data-testid="edit-chip" data-state="ready" />;
  const label = compact ? (c.label.split(' · ')[0] as string) : c.label;
  return <span className={`st-chip chip-${c.chip}`} role="status" aria-live="polite" data-testid="edit-chip" data-state={c.chip} title={c.label}>{label}</span>;
}

/**
 * The long tasks that are running, each with how far it is and a Stop button. Stopping ends the task at its next step with
 * nothing written. The bar is a real progress element, so a screen reader announces it, and the percentage is shown as text.
 */
/** How long a task runs before the progress strip appears for it. */
const JOB_STRIP_DELAY_MS = 350;

export function JobStrip({ inline = false }: { inline?: boolean }) {
  const jobs = useStore((x) => x.jobs);
  // A task that ends within a moment (a search preview, a small export) never shows the strip: it would only make the layout jump.
  const [, setTick] = useState(0);
  const all = Object.values(jobs);
  const now = Date.now();
  const list = inline ? all : all.filter((j) => now - j.startedAt >= JOB_STRIP_DELAY_MS);
  const nextDue = inline ? null : all.filter((j) => now - j.startedAt < JOB_STRIP_DELAY_MS).reduce<number | null>((m, j) => { const d = JOB_STRIP_DELAY_MS - (now - j.startedAt); return m === null || d < m ? d : m; }, null);
  useEffect(() => {
    if (nextDue === null) return undefined;
    const t = setTimeout(() => setTick((n) => n + 1), nextDue + 5);
    return () => clearTimeout(t);
  }, [nextDue, all.length]);
  if (list.length === 0) return null;
  return (
    <div className={inline ? 'job-strip inline' : 'job-strip'} data-testid="job-strip">
      {list.map((j) => {
        const pct = Math.max(0, Math.min(100, Math.round((100 * j.done) / Math.max(1, j.total))));
        return (
          <div key={j.jobId} className="job" data-testid="job" data-job={j.jobId}>
            <span className="job-label" data-testid="job-label">{j.label}</span>
            <progress max={100} value={pct} aria-label={j.label} data-testid="job-progress" />
            <span className="job-pct" data-testid="job-pct">{j.stopping ? '' : `${pct}%`}</span>
            <button type="button" onClick={() => void stopJob(j.jobId)} disabled={j.stopping} data-testid="job-stop" title="Stop. Nothing is changed or kept.">{j.stopping ? 'Stopping…' : 'Stop'}</button>
          </div>
        );
      })}
    </div>
  );
}

export function StatusBar({ s, columns }: { s: Session | null; columns: number }) {
  const info = useStore((x) => x.toasts.filter((t) => t.kind === 'info').slice(-1)[0]);
  const exportingNow = useStore((x) => !!x.exporting?.busy && !x.exporting.result && !x.exporting.error);
  const saveBad = s?.summary.saveStatus === 'save-failed' || s?.status === 'Save failed';
  const rows = s?.summary.records.length ?? 0;
  const hiddenRows = s ? rows - rowViewOf(s).count : 0;
  const rowIndex = s?.sel ? s.summary.records.findIndex((r) => r.id === s.sel!.recordId) : -1;
  const block = s && isBlock(s) ? selectionRows(s) : null;
  const search = s?.search;
  const current = search?.revision === s?.summary.revision;
  const matches = search && current ? (search.exact ? search.exact.effectiveTotal : search.target === 'motif' && search.motif ? search.motif.total : search.ungapped ? search.ungapped.hits.length : null) : null;
  const moreMatches = !!(search && current && search.ungapped?.truncated);
  const marksTotal = s?.marks?.total ?? null;
  const bar = useRef<HTMLElement>(null);
  const width = useRemWidth(bar);
  // The case name is on its tab and the columns in view are a convenience, so they give way first when the bar is narrow.
  const showCase = width >= 70;
  const showView = width >= 58;
  return (
    <footer className="statusbar" ref={bar} data-testid="status-bar">
      <span className="st-msg" role="status" aria-live="polite" data-testid="status-message">{exportingNow ? 'Writing and checking the file…' : info ? info.message : ''}</span>
      {s ? (
        <>
          {showCase && <span className="st-item" data-testid="st-case" title="Case"><Name text={s.summary.alias} /></span>}
          <span className="st-item" data-testid="st-row">{(rowIndex >= 0 ? `Row ${(rowIndex + 1).toLocaleString('en-US')} of ${rows.toLocaleString('en-US')}` : `${rows.toLocaleString('en-US')} rows`) + (hiddenRows > 0 ? ` · ${hiddenRows.toLocaleString('en-US')} hidden` : '')}</span>
          <span className="st-item" data-testid="st-col">
            {s.sel
              ? (s.sel.colEnd > s.sel.col ? `Columns ${s.sel.col + 1}–${s.sel.colEnd + 1}` : `Column ${(s.sel.col + 1).toLocaleString('en-US')}`)
              : `${s.summary.width.toLocaleString('en-US')} columns`}
            {block ? ` · ${rowViewOf(s as Session).between(block.first, block.last).length} rows × ${s.sel!.colEnd - s.sel!.col + 1} columns` : ''}
            {s.readout && s.sel && s.sel.col === s.sel.colEnd ? (s.readout.sequence !== null ? ` · Sequence ${s.readout.sequence.toLocaleString('en-US')}` : ' · gap') : ''}
          </span>
          {matches !== null && <span className="st-item" data-testid="st-matches">{matches.toLocaleString('en-US')}{moreMatches ? '+' : ''} {matches === 1 && !moreMatches ? 'match' : 'matches'}</span>}
          {marksTotal ? <span className="st-item" data-testid="st-marks">{marksTotal.toLocaleString('en-US')} deletion {marksTotal === 1 ? 'mark' : 'marks'}</span> : null}
          <span className="st-item" data-testid="st-zoom">{Math.round(s.zoom * 100)}%</span>
          {showView && <span className="st-item" data-testid="st-view" data-columns={columns}>{columns > 0 ? `${columns} columns in view` : ''}</span>}
          <span className={`st-item st-save${saveBad ? ' bad' : ''}`} role="status" data-testid="save-status" title={s.summary.source.verified ? 'The original snapshot matches its fingerprint.' : 'The original snapshot could not be verified.'}>
            <Icon name={saveBad ? 'warn' : 'check'} size={14} />{s.status}{s.summary.source.verified ? '' : ' · original not verified'}
          </span>
        </>
      ) : null}
    </footer>
  );
}

export function CasePreview({ lengths, marks }: { lengths: number[]; marks: number }) {
  const max = Math.max(1, ...lengths);
  const shown = lengths.slice(0, 12);
  return (
    <svg width="64" height={Math.max(10, shown.length * 5)} role="img" aria-label={`${lengths.length} records; bars are lengths relative within this case${marks ? `; ${marks} places to review` : ''}`}>
      {shown.map((l, i) => <rect key={i} x="0" y={i * 5} width={Math.max(2, (l / max) * 52)} height="3" fill="currentColor" opacity=".55" />)}
      {marks > 0 && <path d="M58 4 l5 5 l-5 5 l-5 -5 z" fill="none" stroke="var(--amber)" strokeWidth="1.8" />}
    </svg>
  );
}

export function CaseRow({ c, index, privacy, onOpen }: { c: import('@seqstudio/contracts').CaseListItem; index: number; privacy: boolean; onOpen: (id: string) => void }) {
  return (
    <button type="button" onClick={() => onOpen(c.caseId)} disabled={c.status === 'damaged'} data-testid="case-row">
      <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: 0 }}>
        <span>{privacy ? `Case ${index + 1}` : <Name text={c.alias} />}{c.pinned ? ' 📌' : ''}</span>
        <span className="sub">{c.status === 'ok' ? c.stateText : c.status === 'source-missing' ? 'Original missing. Use Locate to reconnect it.' : 'Needs recovery. Restore a backup.'}{!privacy && c.lastPosition ? ` · last at ${c.lastPosition.recordAlias}, column ${c.lastPosition.column + 1}` : ''}</span>
      </span>
      {!privacy && <CasePreview lengths={c.recordLengths} marks={c.reviewMarks} />}
    </button>
  );
}

export function EmptyState() {
  const cases = useStore((x) => x.cases);
  const privacy = useStore((x) => x.settings.privacy);
  const loading = useStore((x) => x.loading);
  const [over, setOver] = useState(false);
  const drop = async (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = [...e.dataTransfer.files];
    if (files.length === 0) return;
    const ids: string[] = [];
    const names: string[] = [];
    for (const f of files) {
      const r = await bridge().grantDroppedFile(f);
      if (r.ok) { ids.push((r.data as { grantId: string }).grantId); names.push((r.data as { name?: string }).name ?? f.name); }
      else store.toast('error', r.error.message, r.error.action);
    }
    if (ids.length) await previewGrants(ids, names);
  };
  const openIt = (id: string) => void openCase(id);
  return (
    <main className="empty" data-testid="empty-state">
      <div className={`drop${over ? ' over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => void drop(e)}>
        <BrandMark size={56} />
        <h1 style={{ margin: '.4rem 0 .3rem', fontSize: '1.3rem' }}>Open a sequence file</h1>
        <p className="sub" style={{ margin: '0 0 .8rem' }}>FASTA files open as an alignment or as separate records. The original file is kept untouched; every edit goes into a working revision you can undo and export.</p>
        <div className="row">
          <button type="button" className="primary" onClick={() => void pickAndPreview()} disabled={loading} data-testid="empty-open">Open files…</button>
          <span className="sub">or drop files here</span>
          <button type="button" onClick={() => void restoreBackup()} disabled={loading} data-testid="empty-restore">Restore a backup…</button>
          <button type="button" onClick={() => void openSample()} disabled={loading} data-testid="empty-sample" title="Six invented DNA sequences to practise on. Not data from any study.">Try the sample alignment</button>
          <button type="button" onClick={() => void startTour()} disabled={loading} data-testid="empty-tour" title="A short walk through choosing a place, a change, Undo and Find on the sample alignment. Nothing on your disk is touched.">Take the guided tour</button>
        </div>
        {cases.length > 0 && (
          <>
            <div className="row" style={{ justifyContent: 'space-between', margin: '1.1rem 0 0' }}>
              <h2 style={{ fontSize: '.9rem', margin: 0, color: 'var(--faint)' }}>Recent cases</h2>
              <button type="button" className="quiet" onClick={() => openPanel('projects')} data-testid="empty-projects">Projects…</button>
            </div>
            <ul className="recent" data-testid="recent-list">
              {cases.map((c, i) => (
                <li key={c.caseId}>
                  <CaseRow c={c} index={i} privacy={privacy} onOpen={openIt} />
                  {c.status === 'source-missing' && <button type="button" className="locate" onClick={() => void locateOriginal(c.caseId)} data-testid="locate-original">Locate the original file…</button>}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </main>
  );
}
export function FatalScreen() {
  const e = useStore((x) => x.fatal);
  if (!e) return null;
  return (
    <main className="fatal" role="alert" data-testid="fatal">
      <h1>Sequence Studio could not start its storage</h1>
      <div className="card err">
        <div style={{ fontWeight: 600 }}>{e.message}</div>
        {e.action && <div className="sub">{e.action}</div>}
      </div>
      <p className="sub">Your cases are stored in the program's data folder and were not changed. Restart the program; if this continues, restore a backup you made earlier.</p>
      <button type="button" className="primary" onClick={() => location.reload()}>Try again</button>
    </main>
  );
}
