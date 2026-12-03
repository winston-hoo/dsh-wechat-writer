/**
 * This plugin ships as plain ESM; there is no TypeScript/React build step.
 *
 * The browser bundle is already written in the window.__ModuleLoader__ format.
 * React must stay external in any future bundle:
 *   react, react/jsx-runtime, react-dom, react-dom/client
 * The DSH web platform provides those modules; bundling a second copy breaks hooks.
 */
const externals = ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client']

console.log(`dsh-wechat-writer: plain ESM, nothing to build. React externals: ${externals.join(', ')}`)
