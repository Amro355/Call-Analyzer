const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

const originalBlockList = config.resolver.blockList || [];
const blockListArray = Array.isArray(originalBlockList)
  ? originalBlockList
  : [originalBlockList];

config.resolver.blockList = [
  ...blockListArray,
  /expo_tmp_\d+/,
];

module.exports = config;
