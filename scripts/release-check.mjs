import {readFile} from 'node:fs/promises';
const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
const pkg = JSON.parse(await readFile('package.json', 'utf8'));
const versions = JSON.parse(await readFile('versions.json', 'utf8'));
const errors = [];
if (manifest.id.includes('obsidian') || !/^[a-z0-9-]+$/.test(manifest.id)) errors.push('Invalid release plugin ID');
if (manifest.version !== pkg.version || versions[manifest.version] !== manifest.minAppVersion) errors.push('Versions do not match');
for (const file of ['README.md', 'LICENSE', 'docs/privacy.md']) await readFile(file);
if (errors.length) {console.error('Release blocked:\n' + errors.join('\n')); process.exitCode = 1;}
else console.log('Release metadata ready.');
