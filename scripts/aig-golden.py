"""Generate offline parity vectors using the pinned original Tencent Python modules.
No network requests, model credentials, numpy or scipy are needed.
"""
import sys, types, importlib.util, json, base64, hashlib
from pathlib import Path
root=Path(__file__).resolve().parents[1]
source=root/'server/vendor/tencent-api-checker/algorithms'
pkg=types.ModuleType('aig_original');pkg.__path__=[str(source)];sys.modules['aig_original']=pkg
common=types.ModuleType('aig_original.common')
def forbidden(*args,**kwargs):raise RuntimeError('Network forbidden in golden generation')
common.http_post_json=forbidden;common.calculate_stats=forbidden;common._ua_headers=lambda h:h
sys.modules[common.__name__]=common

def load(name):
 spec=importlib.util.spec_from_file_location('aig_original.'+name,source/(name+'.py'))
 module=importlib.util.module_from_spec(spec);sys.modules[spec.name]=module;spec.loader.exec_module(module);return module
p=load('pamela');audit=load('relay_audit');sig=load('signature')
normal=[]
for task in p.STUDY_A_TASKS:
 for lang in p.ALL_LANGS:
  for raw in ['7','37','三十七','١٢','１２','blue','正面','heads','орёл','أحمر','sorry I cannot','a long sentence of words','"A"',None]:
   record={'task_id':task,'lang':lang,'raw':raw};normal.append({'input':record,'expected':p.normalize(record)})
glitches=[]
for failed in [[],[1],[2,9],[3,14],[4,10],[5,11,12],[6,13],[7,15],[8],[8,15]]:
 text='\n'.join(f'{i}. '+('[missing]' if i in failed else t) for i,t in enumerate(audit.GLITCH_TOKENS,1))
 audit._chat=lambda *args,**kwargs:(200,{'choices':[{'message':{'content':text},'finish_reason':'stop'}]},1,'gpt-fixture')
 r=audit.probe_glitch_fingerprint('https://unused','fixture','gpt-fixture').data
 glitches.append({'text':text,'finish':'stop','expected':{'analyzable':r['analyzable'],'complete':r['complete'],'failed':r['failed_indices'],'ranked':[{k:c[k] for k in ['family','exact','consistent','confidence','coverage']} for c in r['candidate_families']]}})
signatures=[]
for raw in [b'',bytes(range(256)),b'a'*64,bytes(range(31)),bytes(range(32)),bytes(range(16))*4]:
 text=base64.b64encode(raw).decode();info=sig.parse_signature(text);check=sig._check_signature_structure({'signature':text})
 signatures.append({'value':text,'expected':{'total':info.total_bytes,'length':info.ciphertext_len,'entropy':info.ciphertext_entropy,'model':info.model,'error':bool(info.parse_error)},'passed':check.passed})
refs=p.load_reference(source.parent/'pamela/reference/distributions.json')
ranking_inputs=[{'task_id':task,'lang':lang,'raw':'7'} for task in p.STUDY_A_TASKS for lang in p.ALL_LANGS]
cells={(r['task_id'],r['lang']):{n['normalized']:1.0} for r in ranking_inputs if (n:=p.normalize(r))['answer_class']=='valid'}
ranked=p.rank(refs,cells)
output={'source':'Tencent/AI-Infra-Guard@cae129bc','normalize':normal,'glitch':glitches,'signatures':signatures,'rankingInputs':ranking_inputs,'ranking':ranked[:10]}
(root/'tests/fixtures/aig-python-golden.json').write_text(json.dumps(output,ensure_ascii=False,indent=2)+'\n')
print(f'{len(normal)} normalization / {len(glitches)} glitch / {len(signatures)} signature / top 10 ranking golden vectors')
