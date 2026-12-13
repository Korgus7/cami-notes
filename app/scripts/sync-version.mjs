import fs from 'node:fs';

const raw = (process.argv[2] ?? '').trim().replace(/^v/i, '');
if (!/^\d+\.\d+\.\d+([-.][0-9A-Za-z.]+)?$/.test(raw)) {
  console.log(`Skipping version sync for non-semver ref: "${process.argv[2] ?? ''}"`);
  process.exit(0);
}

for (const file of ['app/package.json', 'app/src-tauri/tauri.conf.json']) {
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  json.version = raw;
  fs.writeFileSync(file, JSON.stringify(json, null, 2) + '\n', 'utf8');
}

const lockPath = 'app/package-lock.json';
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.version = raw;
  if (lock.packages && lock.packages['']) {
    lock.packages[''].version = raw;
  }
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n', 'utf8');
}

const cargoPath = 'app/src-tauri/Cargo.toml';
const cargo = fs.readFileSync(cargoPath, 'utf8');
const updatedCargo = cargo.replace(/^version\s*=\s*"[^"]*"/m, `version = "${raw}"`);
fs.writeFileSync(cargoPath, updatedCargo, 'utf8');

console.log(`Synced app version to ${raw}`);
