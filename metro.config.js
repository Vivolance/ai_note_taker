// Expo's default Metro config, plus one fix: bundle @anthropic-ai/sdk's CommonJS build.
//
// For an `import`, Metro picks the SDK's ES-module build (index.mjs). That build has an import
// cycle (messages → BetaMessageThread → BetaToolRunner → beta → messages) that Metro's module
// emulation can't initialise, so the app crashed at launch with "Cannot read property
// 'BetaToolRunner' of undefined". The CommonJS build handles the same cycle with lazy getters
// (Jest already uses it). Every SDK path must resolve this way, or the bundle gets both builds.
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

const ANTHROPIC_SDK = '@anthropic-ai/sdk';

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === ANTHROPIC_SDK || moduleName.startsWith(`${ANTHROPIC_SDK}/`)) {
    // Node's require.resolve applies the package's "require" export condition.
    return { type: 'sourceFile', filePath: require.resolve(moduleName, { paths: [__dirname] }) };
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
