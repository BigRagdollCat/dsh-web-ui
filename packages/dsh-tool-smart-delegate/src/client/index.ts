/**
 * Browser-half entry stub. This plugin is host-only: it registers a model
 * tool and request-routing listeners in the host process and needs no GUI
 * surface. The package declares no `dsh.client`, so the web shell never loads
 * this bundle; the entry exists only so the shared clientBundle build stays
 * uniform across the repository.
 */

/** Stable cordis plugin name. */
export const name = 'dsh-tool-smart-delegate'

/** No-op browser half. */
export function apply(): void {}
