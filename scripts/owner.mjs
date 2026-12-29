// Makes the owner page's secret address and password, and shows how to use them. Run: npm run owner
// They are kept in data/owner.json, which git ignores. Add "new" to replace them.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../data/owner.json', import.meta.url);
if (!existsSync(file) || process.argv.includes('new')) {
  mkdirSync(new URL('.', file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ path: randomBytes(18).toString('hex'), password: randomBytes(12).toString('base64url') }, null, 2)}\n`);
}
const { path, password } = JSON.parse(readFileSync(file, 'utf8'));
console.log(`
On this computer, with the game running (restart it if you have just made a new key):
  http://localhost:8790/${path}

On the internet: add these two under Environment in your Render service, then deploy.
  ADMIN_PATH      ${path}
  ADMIN_PASSWORD  ${password}
Your page is then at  https://wetline.onrender.com/${path}

Keep the address and the password to yourself.
`);
