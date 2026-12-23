const fs = require('node:fs');
const isMacRelease = process.env.UXR_MAC_RELEASE_BUILD === '1';
const updateUrl = process.env.UXR_UPDATE_URL;
const macIdentity = process.env.CSC_NAME || process.env.UXR_MAC_SIGNING_IDENTITY;
const resources = [];
if (fs.existsSync('native/publish/UxrInput.exe')) resources.push({ from: 'native/publish/UxrInput.exe', to: 'uxr-input.exe' });
if (fs.existsSync('native/gamepad-publish/UxrGamepad.exe')) resources.push({ from: 'native/gamepad-publish/UxrGamepad.exe', to: 'uxr-gamepad.exe' });
if (fs.existsSync('native/mac/publish/UxrMacHelper.app')) resources.push({ from: 'native/mac/publish/UxrMacHelper.app', to: 'UxrMacHelper.app' });

if (isMacRelease) {
  if (!macIdentity) throw new Error('Set CSC_NAME or UXR_MAC_SIGNING_IDENTITY to a Developer ID Application identity.');
  if (!process.env.APPLE_TEAM_ID) throw new Error('APPLE_TEAM_ID is required for a signed/notarized macOS release.');
  const hasApiKey = process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER;
  const hasAppleId = process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD;
  if (!hasApiKey && !hasAppleId) throw new Error('Provide App Store Connect API key credentials or Apple ID/app-specific-password notarization credentials.');
  if (!updateUrl || !/^https:\/\//i.test(updateUrl)) throw new Error('Signed release build requires an HTTPS UXR_UPDATE_URL.');
}

module.exports = {
  appId: 'com.universalexperience.runtime.devicebridge',
  productName: 'UXR Device Bridge',
  asar: true,
  files: ['src/**/*', 'package.json'],
  extraResources: resources,
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    artifactName: 'UXR-Device-Bridge-Windows-${version}-Setup.${ext}',
    signAndEditExecutable: true,
    signExts: ['.exe', '.dll', '.node']
  },
  nsis: { oneClick: false, perMachine: false, allowToChangeInstallationDirectory: true, createDesktopShortcut: true },
  mac: {
    target: [{ target: 'dmg', arch: ['universal'] }, { target: 'zip', arch: ['universal'] }],
    category: 'public.app-category.utilities',
    minimumSystemVersion: '12.3',
    hardenedRuntime: isMacRelease,
    entitlements: 'native/mac/entitlements.mac.plist',
    entitlementsInherit: 'native/mac/entitlements.mac.inherit.plist',
    gatekeeperAssess: false,
    identity: isMacRelease ? macIdentity : null,
    forceCodeSigning: isMacRelease,
    notarize: isMacRelease,
    artifactName: 'UXR-Device-Bridge-macOS-${version}-${arch}.${ext}',
    extendInfo: {
      NSAudioCaptureUsageDescription: 'UXR Device Bridge captures system audio only when you explicitly enable application audio capture for a session.'
    }
  },
  directories: { output: 'release' },
  ...(updateUrl ? { publish: [{ provider: 'generic', url: updateUrl.replace(/\/$/, '') + '/' }] } : {})
};
