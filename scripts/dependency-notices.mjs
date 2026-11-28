import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
const lock=JSON.parse(await readFile('package-lock.json','utf8'));
const sections=['MollyProbe dependency notices\nGenerated from package-lock.json. Third-party licenses remain in force.'];
for(const [folder,pkg] of Object.entries(lock.packages).sort(([a],[b])=>a.localeCompare(b))) {
  if(!folder||pkg.dev)continue;
  const names=await readdir(folder).catch(()=>[]);
  const licenseNames=names.filter(name=>/^(licen[sc]e|copying|notice)(\.|$)/i.test(name));
  const texts=await Promise.all(licenseNames.map(async name=>`${name}\n${await readFile(join(folder,name),'utf8')}`));
  sections.push(`\n${'='.repeat(72)}\n${folder.replace(/^node_modules\//,'')} @ ${pkg.version}\nSPDX: ${pkg.license??'See package'}\n${texts.join('\n\n')||'No root license file in published package; see THIRD_PARTY_NOTICES.md and upstream distribution.'}`);
}
await writeFile('licenses/DEPENDENCY-LICENSES.txt',sections.join('\n').replace(/\r\n/g,'\n').replace(/[ \t]+$/gm,''));
console.log('Collected notices for',sections.length-1,'production packages.');
