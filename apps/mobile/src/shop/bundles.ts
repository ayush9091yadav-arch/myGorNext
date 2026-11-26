import { createContext } from 'react';

/**
 * Ruling 445: the server shows bundles (`me.features.bundles`; off in production, per the owner
 * 26-11-2026). Only the entry points the app draws on its own (the Bundles filter) read it;
 * everything else bundle-related simply has no data from the API while off. Default false.
 */
export const BundlesContext = createContext(false);
