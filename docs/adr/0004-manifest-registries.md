# ADR 0004 — Manifest registries and a plugin boundary

- **Status:** proposed
- **Depends on:** Phase 1 roadmap

## Context

Filters, tools, actions, and commands are arrays in code. Adding one means
editing `filters.js`, `tools.js`, or the shell, and there is no stable surface
for third-party extensions. The shell is already ~2k lines, so the cost of each
addition grows.

## Decision

Move each extension point behind a manifest:

- filter: `{ id, name, group, params, apply, capabilities }`
- tool: `{ id, name, key, icon, onDown, onMove, onUp, overlay }`
- action: `{ id, name, steps }`
- exporter/importer: `{ id, extensions, mime, encode/decode }`
- command: `{ id, label, key, run, enabled, requiresDoc }`

The core ships the same manifests the plugin API will accept. A plugin is a
worker-scoped module that registers manifests and receives a versioned API
object; it cannot touch the DOM or the network directly. Local installs come
first; a static GitHub-hosted index is the marketplace.

## Consequences

- One new filter/tool/exporter becomes one file, not a shell edit.
- The command deck, menus, and tests read the same registry.
- The plugin API becomes a compatibility contract; breaking it needs a version
  bump.
- Sandboxing adds indirection and a performance cost for hot paths. Built-in
  filters and tools stay in-process.
