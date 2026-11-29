# Deadpixel

Deadpixel is a local-first raster editor.

## Language

### Signal Rack

An ordered chain of nondestructive effects applied to the document output or to a layer.

### Painted Signal Rack mask

Editable alpha coverage that controls where a Signal Rack effect applies. Effects that share a mask see the same paint changes, and **DUP** gives the selected effect an independent copy.

### Command deck

The Ctrl+K overlay that searches every menu command, filter, adjustment, and tool. A directive is one entry; recent directives are remembered locally.

### Deploy build

The `dist/` tree produced by `npm run build`. Every local module, stylesheet, worker, and font gets a `?v=<version>-<sha>` query so a release cannot be assembled from mixed caches.

### Share link

A proposed client-side-encrypted `.dpx` link. The server stores ciphertext; the key stays in the URL fragment and never reaches the server.

