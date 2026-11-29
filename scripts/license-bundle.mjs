import './dependency-notices.mjs';
import { copyFile,mkdir } from 'node:fs/promises';
await mkdir('public/licenses',{recursive:true});
for(const [source,name] of [
  ['LICENSE','AGPL-3.0.txt'],['NOTICE','NOTICE.txt'],
  ['THIRD_PARTY_NOTICES.md','THIRD_PARTY_NOTICES.txt'],
  ['licenses/DEPENDENCY-LICENSES.txt','DEPENDENCY-LICENSES.txt'],
  ['server/vendor/lm-detector/LICENSE','lm-detector-MIT.txt'],
  ['server/vendor/tencent-api-checker/LICENSE','tencent-Apache-2.0.txt'],
  ['server/vendor/tencent-api-checker/THIRD_PARTY_NOTICES.md','tencent-NOTICES.txt'],
  ['server/vendor/tencent-api-checker/PAMELA-CC-BY-4.0.txt','PAMELA-CC-BY-4.0.txt'],
  ['server/vendor/gsm8k/LICENSE','GSM8K-MIT.txt'],
])await copyFile(source,'public/licenses/'+name);
console.log('Bundled project, benchmark and dependency licenses.');
