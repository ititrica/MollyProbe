import { randomBytes } from 'node:crypto';
import { access,writeFile,chmod } from 'node:fs/promises';
try{await access('.dev.vars');console.log('.dev.vars already exists; kept existing administrator configuration.')}catch{await writeFile('.dev.vars',`ADMIN_PASSWORD=${randomBytes(24).toString('base64url')}\nAPP_ENV=development\n`,{mode:0o600});await chmod('.dev.vars',0o600);console.log('Created a random administrator password in .dev.vars (owner read/write only). Run npm run db:migrate, npm run dev:api, and npm run dev.');}
