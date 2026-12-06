/* DEADPIXEL command registry.
 *
 * Commands are built from the filter, action, exporter, and tool manifests.
 * Dialogs and shell services arrive through the `ui` object so this module can
 * describe commands without importing the whole shell.
 */

import { FILTERS, defaultParams, BUILTIN_ACTIONS } from './filters.js';
import { exporterRegistry } from './formats.js';
import { createRegistry } from './registry.js';
import { GLCompositor } from './gl-compositor.js';
import { saveProjectFile, copyMergedToClipboard } from './io.js';

const ADJUSTABLE = FILTERS.filter((filter) => filter.group === 'adjust');

export function buildCommands(app, ui) {
  const {
    newDocDialog, templateGalleryDialog, shareDialog, shareLedgerDialog,
    exportDialog, exportLayersDialog, windowsDialog, imageSizeDialog,
    canvasSizeDialog, filterDialog, adjustmentLayerDialog, shortcutsDialog,
    exportDiagnostics, reportIssue, projectSettingsDialog, checkForUpdates,
    aboutDialog, selectRadiusDialog, toast,
  } = ui;

/* Apply a built-in Signal Rack preset to the document (or the active layer)
   without going through the panel. Used by the command deck and FILTER menu. */
function applySignalPreset(app, action, layer = false) {
  const D = app.doc;
  if (!D) return;
  const target = layer ? D.activeLayer : D;
  if (!target) return;
  const next = action.steps.map((step, index) => ({
    id: 'fx_' + Date.now().toString(36) + '_' + index,
    filter: step.filter,
    params: { ...defaultParams(step.filter), ...(step.params || {}) },
    enabled: step.enabled !== false,
    locked: !!step.locked,
    paramLocks: step.paramLocks || {},
    mix: step.mix == null ? 1 : step.mix,
  }));
  const seed = Number.isFinite(action.seed) ? action.seed : target.signalSeed;
  if (target === D) D.replaceEffects(next, 'Preset: ' + action.name, seed);
  else D.replaceLayerEffects(target, next, 'Preset: ' + action.name, seed);
  app.requestRender();
  toast('PRESET PATCHED IN: ' + action.name);
}

/* ============================ commands ============================ */
  const D = () => app.doc;
  const needDoc = (fn) => {
    const wrapped = () => { if (app.doc) fn(); };
    wrapped.requiresDoc = true;
    return wrapped;
  };
  const activeLayer = () => app.doc?.activeLayer || null;
  const hasSelection = () => { const sel = app.doc?.selection; return !!sel && !sel.isEmpty; };
  const isGroup = () => activeLayer()?.type === 'group';
  const isText = () => activeLayer()?.type === 'text';
  const canEditPixels = () => {
    const layer = activeLayer();
    return !!layer && layer.type === 'raster' && !layer.locked;
  };
  const canFilter = () => {
    const layer = activeLayer();
    return !!layer && (layer.type === 'raster' || layer.type === 'text') && !layer.locked;
  };
  const hasLayerBelow = () => {
    const layer = activeLayer();
    const at = layer ? app.doc?.locate(layer.id) : null;
    return !!at && at.index > 0;
  };
  const hasLayerAbove = () => {
    const layer = activeLayer();
    const at = layer ? app.doc?.locate(layer.id) : null;
    return !!at && at.index < at.list.length - 1;
  };
  const hasMask = () => !!activeLayer()?.mask;
  /* An `enabled` predicate may carry the short reason shown when it is false. */
  const available = (reason, test) => {
    const predicate = () => !!(app.doc && test());
    predicate.reason = reason;
    return predicate;
  };
  const cmds = {
    'file.new': { label: 'New…', key: 'Ctrl+Alt+N', run: () => newDocDialog(app) },
    'file.templates': { label: 'New From Template…', key: null, run: () => { templateGalleryDialog(app); } },
    'file.open': { label: 'Open… (.dpx / image)', key: 'Ctrl+O', run: () => app.openFilePicker(false) },
    'file.place': { label: 'Import As Layer…', key: null, run: needDoc(() => app.openFilePicker(true)) },
    'file.save': { label: 'Save Project', key: 'Ctrl+S', run: needDoc(async () => {
      try {
        const result = await saveProjectFile(D(), D()._fileHandle);
        D()._fileHandle = result.handle; D().dirty = false; app.refreshTitle();
        toast(result.native ? 'PROJECT SAVED' : 'PROJECT DOWNLOADED — KEEP IT SOMEWHERE SAFE');
      } catch (error) { if (error?.name !== 'AbortError') toast('PROJECT SAVE FAILED', true); }
    })},
    'file.saveas': { label: 'Save Project As…', key: 'Ctrl+Alt+S', run: needDoc(async () => {
      try {
        const result = await saveProjectFile(D(), null, true);
        D()._fileHandle = result.handle; D().dirty = false; app.refreshTitle(); toast('PROJECT SAVED AS ' + (result.handle?.name || 'DOWNLOAD'));
      } catch (error) { if (error?.name !== 'AbortError') toast('PROJECT SAVE FAILED', true); }
    })},
    'file.share': { label: 'Share Link…', key: null, run: needDoc(() => shareDialog(app)) },
    'file.shares': { label: 'Manage Share Links…', key: null, run: () => { shareLedgerDialog(app); } },
    // exporters are registered in io.js and become commands below
    'file.export.selpng': { label: 'Export Selection (PNG)…', key: null, enabled: available('NEEDS A SELECTION', hasSelection), run: needDoc(() => {
      const b = D().selection?.bounds;
      if (!b) { app.toast('NOTHING SELECTED', true); return; }
      exportDialog(app, 'png', b);
    })},
    'file.export.layers': { label: 'Export Layers as ZIP…', key: null, run: needDoc(() => exportLayersDialog(app)) },
    'file.windows': { label: 'Get Windows App…', key: null, run: () => windowsDialog(app) },

    'edit.undo': { label: 'Undo', key: 'Ctrl+Z', enabled: () => !!D()?.history.canUndo, run: needDoc(() => { D().history.undo(); app.requestRender(); }) },
    'edit.redo': { label: 'Redo', key: 'Ctrl+Shift+Z', enabled: () => !!D()?.history.canRedo, run: needDoc(() => { D().history.redo(); app.requestRender(); }) },
    'edit.fill': { label: 'Fill With Foreground', key: null, enabled: available('NEEDS A RASTER LAYER', canEditPixels), run: needDoc(() => app.fillActive()) },
    'edit.clear': { label: 'Clear', key: 'Delete', enabled: available('NEEDS A RASTER LAYER', canEditPixels), run: needDoc(() => app.clearActive()) },
    'edit.copymerged': { label: 'Copy Merged', key: 'Ctrl+Shift+C', run: needDoc(async () => {
      try {
        await copyMergedToClipboard(D());
        toast('MERGED FRAME ON THE CLIPBOARD');
      } catch (error) {
        toast(error?.message || 'COPY FAILED', true);
      }
    })},
    'edit.transform': { label: 'Free Transform', key: 'Ctrl+T', enabled: available('ADJUSTMENT LAYER — EDIT ITS MASK INSTEAD', () => { const layer = activeLayer(); return !!layer && !layer.locked && layer.type !== 'adjust'; }), run: needDoc(() => app.enterTransform()) },

    'image.size': { label: 'Image Size…', key: null, run: needDoc(() => imageSizeDialog(app)) },
    'image.canvas': { label: 'Canvas Size…', key: null, run: needDoc(() => canvasSizeDialog(app)) },
    'image.cropsel': { label: 'Crop To Selection', key: null, enabled: available('NEEDS A SELECTION', hasSelection), run: needDoc(() => {
      const b = D().selection?.bounds;
      if (!b) { toast('NO SELECTION', true); return; }
      D().history.transaction('Crop to selection', () => {
        D().deselect();
        D().crop(b);
      });
      app.fitView();
    })},
    'image.rot90': { label: 'Rotate 90° CW', key: null, run: needDoc(() => { D().rotateDoc(90); app.fitView(); }) },
    'image.rot270': { label: 'Rotate 90° CCW', key: null, run: needDoc(() => { D().rotateDoc(270); app.fitView(); }) },
    'image.rot180': { label: 'Rotate 180°', key: null, run: needDoc(() => D().rotateDoc(180)) },
    'image.fliph': { label: 'Flip Horizontal', key: null, run: needDoc(() => D().flipDoc(true)) },
    'image.flipv': { label: 'Flip Vertical', key: null, run: needDoc(() => D().flipDoc(false)) },

    'layer.new': { label: 'New Layer', key: 'Ctrl+Shift+N', run: needDoc(() => D().addLayer()) },
    'layer.dupe': { label: 'Duplicate Layer', key: 'Ctrl+J', enabled: available('NEEDS A LAYER', () => !!activeLayer()), run: needDoc(() => D().duplicateLayer()) },
    'layer.delete': { label: 'Delete Layer', key: null, enabled: available('NEEDS ANOTHER LAYER', () => D().flatLayers.filter(layer => layer.type !== 'group').length > 1), run: needDoc(() => D().removeLayer()) },
    'layer.up': { label: 'Move Layer Up', key: null, enabled: available('NO LAYER ABOVE TO SWAP WITH', hasLayerAbove), run: needDoc(() => D().moveWithinSiblings(D()._activeId, 1)) },
    'layer.down': { label: 'Move Layer Down', key: null, enabled: available('NO LAYER BELOW TO SWAP WITH', hasLayerBelow), run: needDoc(() => D().moveWithinSiblings(D()._activeId, -1)) },
    'layer.group': { label: 'Group Layers', key: 'Ctrl+G', enabled: available('NEEDS A LAYER', () => !!activeLayer()), run: needDoc(() => {
      if (!D().groupFromActive()) app.toast('LAYER GROUP NESTING LIMIT REACHED', true);
    }) },
    'layer.clip': { label: 'Create Clipping Mask', key: 'Ctrl+Alt+G', enabled: available('NEEDS A LAYER BELOW', hasLayerBelow), run: needDoc(() => D().setClipped()) },
    'layer.merge': { label: 'Merge Down', key: 'Ctrl+E', enabled: available('NEEDS A LAYER BELOW', hasLayerBelow), run: needDoc(() => {
      if (!D().mergeDown()) app.toast('MERGE DOWN NEEDS TWO LAYERS THAT CAN BE COMBINED WITHOUT CHANGING THE IMAGE', true);
    }) },
    'layer.rasterizegroup': { label: 'Merge Group Contents', key: null, enabled: available('SELECT A GROUP', isGroup), run: needDoc(() => {
      const l = D().activeLayer;
      if (l?.type !== 'group') app.toast('SELECT A GROUP TO MERGE ITS CONTENTS', true);
      else if (!D().rasterizeGroup()) app.toast('PASS THROUGH NEEDS LAYERS OUTSIDE THIS GROUP', true);
    })},
    'layer.flatten': { label: 'Flatten Image', key: null, run: needDoc(() => D().flatten()) },
    'layer.rasterize': { label: 'Rasterize Text', key: null, enabled: available('SELECT A TEXT LAYER', isText), run: needDoc(() => D().rasterizeLayer()) },

    'layer.maskreveal': { label: 'Layer Mask ▸ Reveal All', key: null, run: needDoc(() => { D().addLayerMask(null, 'reveal-all'); app.setMaskTarget(true); }) },
    'layer.maskhide': { label: 'Layer Mask ▸ Hide All', key: null, run: needDoc(() => { D().addLayerMask(null, 'hide-all'); app.setMaskTarget(true); }) },
    'layer.maskfromsel': { label: 'Layer Mask ▸ Reveal Selection', key: null, run: needDoc(() => {
      if (!D().selection) { app.toast('NO SELECTION — REVEALING ALL', true); }
      D().addLayerMask(null, 'reveal-sel', 'Reveal-selection mask');
      app.setMaskTarget(true);
    })},
    'layer.maskhidefromsel': { label: 'Layer Mask ▸ Hide Selection', key: null, run: needDoc(() => {
      if (!D().selection) { app.toast('NO SELECTION — HIDING ALL', true); }
      D().addLayerMask(null, 'hide-sel', 'Hide-selection mask');
      app.setMaskTarget(true);
    })},
    'layer.masktoggle': { label: 'Layer Mask ▸ Disable / Enable', key: null, enabled: available('NO LAYER MASK', hasMask), run: needDoc(() => { D().toggleLayerMaskEnabled(); app.setMaskTarget(app.maskTarget); }) },
    'layer.maskapply': { label: 'Layer Mask ▸ Apply', key: null, enabled: available('NO LAYER MASK', hasMask), run: needDoc(() => {
      const l = D().activeLayer;
      if (!l?.mask) { app.toast('THIS LAYER HAS NO MASK', true); return; }
      D().deleteLayerMask(null, true, 'Apply mask');
      app.setMaskTarget(false);
    })},
    'layer.maskdelete': { label: 'Layer Mask ▸ Delete', key: null, enabled: available('NO LAYER MASK', hasMask), run: needDoc(() => {
      if (!D().activeLayer?.mask) { app.toast('THIS LAYER HAS NO MASK', true); return; }
      D().deleteLayerMask(null, false);
      app.setMaskTarget(false);
    })},

    'select.all': { label: 'Select All', key: 'Ctrl+A', run: needDoc(() => D().selectAll()) },
    'select.none': { label: 'Deselect', key: 'Ctrl+D', run: needDoc(() => D().deselect()) },
    'select.invert': { label: 'Invert Selection', key: 'Ctrl+Shift+I', run: needDoc(() => D().invertSelection()) },
    'select.quickmask': { label: 'Quick Mask (Q to exit)', key: 'Q', run: needDoc(() => app.setQuickMask(!app.quickMask)) },
    'select.bycolor': { label: 'Select By Color', key: null, run: needDoc(() => app.setTool('colorsel')) },
    'select.feather': { label: 'Feather Selection…', key: null, enabled: available('NEEDS A SELECTION', hasSelection), run: needDoc(async () => {
      if (!D().selection || D().selection.isEmpty) { app.toast('NOTHING SELECTED', true); return; }
      const px = await selectRadiusDialog('FEATHER SELECTION', 'Feather radius px', 4);
      if (px && !D().featherSelection(px)) app.toast('NOTHING SELECTED', true);
    }) },
    'select.expand': { label: 'Expand Selection…', key: null, enabled: available('NEEDS A SELECTION', hasSelection), run: needDoc(async () => {
      if (!D().selection || D().selection.isEmpty) { app.toast('NOTHING SELECTED', true); return; }
      const px = await selectRadiusDialog('EXPAND SELECTION', 'Expand by px', 4);
      if (px && !D().growSelection(px)) app.toast('NOTHING SELECTED', true);
    }) },
    'select.contract': { label: 'Contract Selection…', key: null, enabled: available('NEEDS A SELECTION', hasSelection), run: needDoc(async () => {
      if (!D().selection || D().selection.isEmpty) { app.toast('NOTHING SELECTED', true); return; }
      const px = await selectRadiusDialog('CONTRACT SELECTION', 'Contract by px', 4);
      if (px && !D().growSelection(px, true)) app.toast('NOTHING SELECTED', true);
    }) },

    'filter.repeat': { label: 'Repeat Last Filter', key: 'Ctrl+F', enabled: available('NO LAST FILTER', () => !!app.lastFilter), run: needDoc(() => app.repeatLastFilter()) },

    'view.zoomin': { label: 'Zoom In', key: 'Ctrl+=', run: needDoc(() => app.zoomAt(null, null, 1.25)) },
    'view.zoomout': { label: 'Zoom Out', key: 'Ctrl+-', run: needDoc(() => app.zoomAt(null, null, 1 / 1.25)) },
    'view.fit': { label: 'Fit On Screen', key: 'Ctrl+0', run: needDoc(() => app.fitView()) },
    'view.hundred': { label: 'Actual Pixels (100%)', key: 'Ctrl+1', run: needDoc(() => app.setZoom(1)) },
    'view.gpu': { label: 'Toggle GPU Compositor', key: null, enabled: available('WEBGL2 UNAVAILABLE', () => GLCompositor.available()), run: needDoc(() => {
      let current = null;
      try { current = localStorage.getItem('deadpixel.gpu'); } catch (_) { /* private mode */ }
      const on = current !== 'on';
      try { localStorage.setItem('deadpixel.gpu', on ? 'on' : 'off'); } catch (_) { /* private mode */ }
      D().setGPU(on);
      app.requestRender();
      toast(on ? 'GPU COMPOSITOR ON' : 'GPU COMPOSITOR OFF — CANVAS2D');
    }) },
    'view.fullscreen': { label: 'Fullscreen', key: null, run: () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen();
    }},

    'help.shortcuts': { label: 'Keyboard Shortcuts', key: null, run: () => shortcutsDialog() },
    'help.commands': { label: 'Command Deck…', key: null, run: () => app.openPalette?.() },
    'help.diagnostics': { label: 'Export Diagnostics…', key: null, run: () => exportDiagnostics(app) },
    'help.report': { label: 'Report Issue… ↗', key: null, run: () => reportIssue(app) },
    'help.projectsettings': { label: 'Local Project Settings…', key: null, run: () => projectSettingsDialog() },
    'help.updates': { label: 'Check for Updates…', key: null, run: () => checkForUpdates(false) },
    'help.about': { label: 'About DEADPIXEL', key: null, run: () => aboutDialog() },
    'help.home': { label: 'deadplug.digital ↗', key: null, run: () => window.open('https://deadplug.digital', '_blank') },
  };
  // adjustments + filters as commands
  for (const f of FILTERS) {
    cmds['fx.' + f.id] = { label: f.name + (f.params.length ? '…' : ''), key: null, enabled: available('RASTER LAYER ONLY', canFilter), run: needDoc(() => filterDialog(app, f.id)) };
  }
  // exporters as commands
  for (const exporter of exporterRegistry.items) {
    cmds['file.export.' + exporter.id] = {
      label: exporter.commandLabel + '…',
      key: exporter.key || null,
      run: needDoc(() => exportDialog(app, exporter.id)),
    };
    if (exporter.id !== 'png' && exporter.id !== 'psd-layered') {
      cmds['file.export.sel.' + exporter.id] = {
        label: 'Export Selection (' + exporter.name + ')…',
        key: null,
        enabled: available('NEEDS A SELECTION', hasSelection),
        run: needDoc(() => exportDialog(app, exporter.id, D().selection.bounds)),
      };
    }
  }
  // built-in Signal Rack presets
  for (const action of BUILTIN_ACTIONS) {
    cmds['preset.' + action.id] = {
      label: 'Signal Preset: ' + action.name,
      key: null,
      run: needDoc(() => applySignalPreset(app, action)),
    };
  }
  // adjustment layers (LAYER > New Adjustment Layer)
  for (const f of ADJUSTABLE) {
    cmds['adj.' + f.id] = { label: f.name + (f.params.length ? '…' : ''), key: null, run: needDoc(() => {
      const layer = D().addAdjustmentLayer(f.id, defaultParams(f.id), f.name);
      app.refreshLayers();
      app.requestRender();
      adjustmentLayerDialog(app, layer);
    }) };
  }
  const registry = createRegistry('command', {
    keyed: true,
    validate: (command) => {
      if (typeof command.label !== 'string' || !command.label) throw new Error(`command "${command.id}": manifest needs a label`);
      if (typeof command.run !== 'function') throw new Error(`command "${command.id}": manifest needs a run function`);
    },
  });
  for (const [id, command] of Object.entries(cmds)) {
    registry.register({
      id,
      label: command.label,
      key: command.key || null,
      run: command.run,
      requiresDoc: !!command.run?.requiresDoc,
      enabled: typeof command.enabled === 'function' ? command.enabled : null,
    });
  }
  return registry.map;
}

export const MENU_LAYOUT = [
  ['FILE', ['file.new', 'file.templates', 'file.open', 'file.place', null, 'file.save', 'file.saveas', 'file.share', 'file.shares', null,
    { sub: 'EXPORT', items: () => exporterRegistry.items.map(exporter => 'file.export.' + exporter.id) },
    { sub: 'EXPORT SELECTION', items: () => exporterRegistry.items
      .filter(exporter => exporter.id !== 'psd-layered')
      .map(exporter => exporter.id === 'png' ? 'file.export.selpng' : 'file.export.sel.' + exporter.id) },
    null, 'file.export.layers', null, 'file.windows']],
  ['EDIT', ['edit.undo', 'edit.redo', null, 'edit.fill', 'edit.clear', 'edit.copymerged', null, 'edit.transform']],
  ['IMAGE', ['image.size', 'image.canvas', 'image.cropsel', null,
    { sub: 'ADJUSTMENTS', items: () => FILTERS.filter(f => f.group === 'adjust').map(f => 'fx.' + f.id) },
    null, 'image.rot90', 'image.rot270', 'image.rot180', 'image.fliph', 'image.flipv']],
  ['LAYER', ['layer.new', 'layer.dupe', 'layer.delete', null, 'layer.up', 'layer.down', null,
    'layer.group', 'layer.clip',
    { sub: 'NEW ADJUSTMENT LAYER', items: () => ADJUSTABLE.map(f => 'adj.' + f.id) },
    { sub: 'LAYER MASK', items: ['layer.maskreveal', 'layer.maskhide', 'layer.maskfromsel', 'layer.maskhidefromsel', null, 'layer.masktoggle', 'layer.maskapply', 'layer.maskdelete'] },
    null, 'layer.merge', 'layer.rasterizegroup', 'layer.rasterize', null, 'layer.flatten']],
  ['SELECT', ['select.all', 'select.none', 'select.invert', null, 'select.feather', 'select.expand', 'select.contract', null, 'select.quickmask', 'select.bycolor']],
  ['FILTER', ['filter.repeat', null, { sub: 'SIGNAL PRESETS', items: () => BUILTIN_ACTIONS.map(a => 'preset.' + a.id) }, null, { sub: 'ALL FILTERS', items: () => FILTERS.filter(f => f.group === 'filter').map(f => 'fx.' + f.id) }]],
  ['VIEW', ['view.zoomin', 'view.zoomout', 'view.fit', 'view.hundred', null, 'view.gpu', 'view.fullscreen']],
  ['HELP', ['help.commands', 'help.shortcuts', 'help.projectsettings', 'help.updates', 'help.diagnostics', 'help.report', null, 'help.about', 'file.windows', 'help.home']],
];

