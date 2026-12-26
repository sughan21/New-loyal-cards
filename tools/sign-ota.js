// Builds and signs ota/bundle.json, the screen update the Android apps download.
//   node tools/sign-ota.js            build and sign from the current web files
//   node tools/sign-ota.js --genkey   make the signing key (once) and print the PUBLIC key
// Nothing reaches the apps until ota/ is pushed to GitHub.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
const keyFile = process.env.OTA_KEY || path.join(os.homedir(), '.sugarcubes', 'ota-private.pem');

const publicKey = () => crypto.createPublicKey(fs.readFileSync(keyFile))
  .export({ type: 'spki', format: 'der' }).toString('base64');

if (process.argv.includes('--genkey')) {
  if (!fs.existsSync(keyFile)) {
    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
  }
  console.log(publicKey());
  process.exit(0);
}

const files = {};
function add(rel) {
  const full = path.join(root, rel);
  if (fs.statSync(full).isDirectory()) {
    fs.readdirSync(full).forEach((name) => add(rel + '/' + name));
  } else if (/\.(html|js|css|json)$/.test(rel)) {
    files[rel] = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
  }
}
['index.html', 'owner.html', 'index.v2.html', 'owner.v2.html', 'download.html', 'style.css', 'css', 'js'].forEach(add);

// The oldest app that has every native feature these files use. Raise it when the web code
// starts calling something new on AndroidBridge.
const minNative = 57;
const version = Math.floor(Date.now() / 1000);
const bundle = Buffer.from(JSON.stringify({ version, minNative, files }));
const signature = crypto.sign('sha256', bundle, fs.readFileSync(keyFile)).toString('base64');

fs.mkdirSync(path.join(root, 'ota'), { recursive: true });
fs.writeFileSync(path.join(root, 'ota', 'bundle.json'), bundle);
fs.writeFileSync(path.join(root, 'ota', 'bundle.sig'), signature);
console.log(`ota/bundle.json: version ${version}, ${Object.keys(files).length} files, ${bundle.length} bytes`);
