import * as nodeModule from 'node:module';
import { resolve } from './browser-contract-loader.mjs';

// Use the same narrow mapping without a loader thread where Node supports it.
if (nodeModule.registerHooks) nodeModule.registerHooks({ resolve });
else nodeModule.register('./browser-contract-loader.mjs', import.meta.url);
