// Loads Node's built-in SQLite module (Node 22.5+) without any bundler
// ever seeing the `node:` specifier.
//
// This file is intentionally NOT part of the module graph:
// `price-history-store.ts` reads it from disk and executes it with `vm`
// at runtime. Netlify's Webpack build cannot resolve `node:` URIs
// ("UnhandledSchemeError"), its bundling plugin ignores
// `serverExternalPackages`, Webpack stubs the `module` built-in inside
// the bundle (breaking in-bundle `createRequire`), and a dynamic
// `import()` of an absolute path is rewritten into a context module
// that cannot reach files outside the bundle. Executing this file
// under Node's real module system sidesteps all of it: `createRequire`
// here is the genuine one, and the specifier is built at runtime so no
// bundler ever analyzes it.
const { createRequire } = require('module');

const requireFn = createRequire(__filename);
const specifier = ['node', 'sqlite'].join(':');

let sqlite = null;
try {
  sqlite = requireFn(specifier);
} catch {
  sqlite = null;
}

module.exports = { sqlite, createRequire };
module.exports.default = sqlite;
