const { getDefaultConfig } = require('/home/sa/Desktop/GroNext/mygronext-brandfable/apps/mobile/node_modules/expo/metro-config');
const config = getDefaultConfig('/home/sa/Desktop/GroNext/mygronext-brandfable/apps/mobile');
const prev = config.resolver.resolveRequest;
config.resolver.resolveRequest = (ctx, name, platform) => {
  if (name === 'expo-secure-store') return { type: 'sourceFile', filePath: '/tmp/claude-1002/-home-sa-Desktop-GroNext/f74c4f78-6fe8-4983-b1da-8585e258cd99/scratchpad/bl/metro/secure-store-stub.js' };
  if (/exports\/findNodeHandle$/.test(name) || /exports\/findNodeHandle\/index/.test(name)) return { type: 'sourceFile', filePath: __dirname + '/fnh-stub.js' };
  return (prev || ctx.resolveRequest)(ctx, name, platform);
};
config.watchFolders = [...(config.watchFolders || []), '/tmp/claude-1002/-home-sa-Desktop-GroNext/f74c4f78-6fe8-4983-b1da-8585e258cd99/scratchpad/bl/metro'];
module.exports = config;
