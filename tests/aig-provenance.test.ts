import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { describe,it,expect } from 'vitest';
import tencent from '../server/vendor/tencent-api-checker/provenance.json';
import gsm from '../server/vendor/gsm8k/provenance.json';
const hash=(relative:string)=>createHash('sha256').update(readFileSync(new URL('../server/vendor/'+relative,import.meta.url))).digest('hex');
describe('pinned source and benchmark integrity',()=>{
 it.each(Object.entries({...tencent.sha256,...tencent.generatedSha256}))('preserves Tencent source/data %s',(file,expected)=>expect(hash('tencent-api-checker/'+file)).toBe(expected));
 it('preserves the approved original GSM8K twenty-question subset and license',()=>{
  expect(hash('gsm8k/questions.json')).toBe(gsm.selectedSha256);expect(hash('gsm8k/LICENSE')).toBe(gsm.licenseSha256);
 });
});
