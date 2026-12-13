'use strict';
// Re-signs the packaged Mac app with a stable local certificate so macOS keeps
// Accessibility, Input Monitoring, Microphone and Screen & System Audio Recording
// permissions across rebuilds. An ad hoc signature identifies the app by a
// per-build hash, so every rebuild looked like a new app and lost them.
//
// One-time setup: scripts/make-signing-cert.sh creates "Murmur Local Signing"
// in your login keychain. Without it the build keeps the ad hoc signature.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const IDENTITY = process.env.MURMUR_SIGN_IDENTITY || 'Murmur Local Signing';

exports.default = async context => {
  if (context.electronPlatformName !== 'darwin') return;
  const found = spawnSync('/usr/bin/security', ['find-identity', '-p', 'codesigning'], { encoding: 'utf8' });
  if (!found.stdout.includes(`"${IDENTITY}"`)) {
    console.log(`  • local signing identity "${IDENTITY}" not found; keeping the ad hoc signature (run scripts/make-signing-cert.sh)`);
    return;
  }
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const entitlements = path.join(__dirname, '..', 'build', 'entitlements.mac.plist');
  const signed = spawnSync('/usr/bin/codesign',
    ['--force', '--sign', IDENTITY, '--options', 'runtime', '--entitlements', entitlements, app],
    { stdio: 'inherit', timeout: 120000 });
  if (signed.status !== 0) throw new Error(`codesign with "${IDENTITY}" failed`);
  console.log(`  • signed with stable local identity "${IDENTITY}"`);
};
