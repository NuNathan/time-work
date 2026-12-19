const { spawn, spawnSync } = require('node:child_process');
const { networkInterfaces } = require('node:os');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const port = process.env.RCT_METRO_PORT;

// Expo has chosen its port by the time it loads Metro's config. Only override
// the default LAN URL for a dev server running behind WSL's NAT.
function needsWindowsRelay() {
  if (!process.env.WSL_DISTRO_NAME || process.argv[2] !== 'start' || !port) return false;
  if (process.env.REACT_NATIVE_PACKAGER_HOSTNAME || process.env.EXPO_PACKAGER_PROXY_URL) return false;

  // Includes --host localhost, -m tunnel and --host=localhost.
  const args = process.argv.slice(3).flatMap(arg => arg.split('='));
  if (args.some(arg => ['--localhost', '--tunnel', 'localhost', 'tunnel'].includes(arg))) return false;

  const mode = spawnSync('wslinfo', ['--networking-mode'], { encoding: 'utf8' });
  return mode.stdout?.trim() === 'nat';
}

async function configureWindowsRelay() {
  const host = networkInterfaces().eth0?.find(ip => ip.family === 'IPv4')?.address;
  if (!host) throw new Error('Missing WSL network address');

  const relay = spawn('node.exe', ['scripts/expo-lan.js', host, port], {
    cwd: __dirname,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  // Wait until Windows has bound the LAN port before Expo prints its QR code.
  const address = await new Promise((resolve, reject) => {
    relay.once('error', reject);
    relay.once('exit', () => reject(new Error('Windows relay stopped')));
    relay.stdout.once('data', data => resolve(data.toString().trim()));
  });
  process.env.REACT_NATIVE_PACKAGER_HOSTNAME = address;
  console.log(`Expo Go on your LAN: exp://${address}:${port}`);
  relay.once('exit', () => console.warn('Windows LAN relay stopped.'));
}

module.exports = config;
if (needsWindowsRelay()) {
  module.exports = configureWindowsRelay()
    .catch(error => console.warn(`Expo is using its WSL address. LAN relay unavailable: ${error.message}`))
    .then(() => config);
}
