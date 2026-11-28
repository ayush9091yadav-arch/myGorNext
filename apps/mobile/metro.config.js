// LOCAL SCREENSHOT HARNESS ONLY - never commit
const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
const prev = config.resolver.resolveRequest;
config.resolver.resolveRequest = (ctx, name, platform) => {
  if (name === 'expo-secure-store' && platform === 'web') return { type: 'sourceFile', filePath: '/home/sa/mygronext-demo-real/scratch/amazon-v2/app/secure-store-stub.js' };
  return (prev || ctx.resolveRequest)(ctx, name, platform);
};
config.watchFolders = [...(config.watchFolders || []), '/home/sa/mygronext-demo-real/scratch/amazon-v2/app'];
module.exports = config;
