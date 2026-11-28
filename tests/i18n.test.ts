import { describe,expect,it } from 'vitest';
import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import ts from 'typescript';
import { messages } from '../src/lib/messages';
import { translate } from '../src/lib/i18n';
describe('interface translations',()=>{
  it('covers every literal translation key in the React interface',()=>{
    const missing=new Set<string>();
    for(const file of [...globSync('src/**/*.tsx'),...globSync('src/lib/*.ts')]){
      const tree=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,file.endsWith('.tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
      function visit(node:ts.Node){
        if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='t'&&node.arguments[0]&&ts.isStringLiteral(node.arguments[0])){
          const key=node.arguments[0].text;
          if(/[\u3400-\u9fff]/.test(key)&&!messages[key])missing.add(key);
        }
        ts.forEachChild(node,visit);
      }visit(tree);
    }
    expect([...missing]).toEqual([]);
  });
  it('preserves dynamic values and maintains placeholders in all languages',()=>{
    const slots=(value:string)=>[...value.matchAll(/\{\d+\}/g)].map(m=>m[0]).sort();
    for(const [key,versions]of Object.entries(messages))for(const value of versions){expect(value.length,key).toBeGreaterThan(0);expect(slots(value),key).toEqual(slots(key));}
    expect(translate('样本 {0}','en',{'0':2})).toBe('Sample 2');
    expect(translate('样本 {0}','ja',{'0':3})).toBe('サンプル 3');
    expect(translate('my-private-model','en')).toBe('my-private-model');
    expect(translate('my-private-model','ja')).toBe('my-private-model');
  });
});
