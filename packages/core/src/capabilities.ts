// A property read survives the initial library build. The consuming Vite
// plugin can still specialize each binding, and other minifiers can fold
// the defaults after tree shaking.
/** @smolter/mount */
const defaults = { enabled: true };
export const browserHistory = defaults.enabled;
export const documentHydration = defaults.enabled;
export const linkData = defaults.enabled;
export const hashHistory = defaults.enabled;
export const deploymentRecovery = defaults.enabled;
export const rootData = defaults.enabled;
// Mixed, fixed tables can identify exactly which routes run browser handlers.
// Dynamic, manual or undiscovered tables always use full preparation.
export type HandlerSelection = boolean | readonly boolean[];
export const prepareHandlers: HandlerSelection = defaults.enabled;
