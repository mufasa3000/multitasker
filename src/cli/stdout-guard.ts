/**
 * Side-effect module: in the stdio MCP server stdout carries protocol messages only, but
 * dependencies (pdf.js inside unpdf, its wasm glue) log through console.log/info/debug, which
 * Bun writes to stdout. Importing this module first routes those methods to stderr.
 */
const toStderr = (...args: unknown[]): void => {
  console.error(...args);
};

console.log = toStderr;
console.info = toStderr;
console.debug = toStderr;
