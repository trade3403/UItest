import json, subprocess, pathlib, base64, time, uuid, signal, os, re
out=pathlib.Path('design-v3/.app/message-evidence')
result={'status':'not_completed','kind':'OpenDesign MCP','note':'Independent model review must return a completed review; import alone is not approval.'}
p=subprocess.Popen(['docker','exec','-i','gc-message-od','node','apps/daemon/dist/cli.js','mcp','--daemon-url','http://127.0.0.1:7456'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
seq=0
def timed_out(signum, frame): raise TimeoutError('OpenDesign review exceeded the time budget')
signal.signal(signal.SIGALRM, timed_out)
signal.alarm(720)
def payload(r):
 if isinstance(r.get('structuredContent'),dict): return r['structuredContent']
 for item in r.get('content',[]):
  try:
   x=json.loads(item.get('text',''))
   if isinstance(x,dict):return x
  except ValueError:pass
 return r
def send(method,params=None,notify=False):
 global seq
 msg={'jsonrpc':'2.0','method':method}
 if params is not None: msg['params']=params
 if not notify:
  seq+=1
  msg['id']=seq
 p.stdin.write(json.dumps(msg)+'\n');p.stdin.flush()
 if notify:return
 while True:
  line=p.stdout.readline()
  if not line:raise RuntimeError('MCP closed')
  try:r=json.loads(line)
  except ValueError:continue
  if r.get('id')!=seq:continue
  if 'error' in r:raise RuntimeError(str(r['error']))
  return r['result']
def call(name,args):
 print('OpenDesign MCP:',name,flush=True)
 r=send('tools/call',{'name':name,'arguments':args})
 if r.get('isError'):raise RuntimeError(name+': '+str(r.get('content'))[:2000])
 return r
try:
 result['initialize']=send('initialize',{'protocolVersion':'2024-11-05','capabilities':{},'clientInfo':{'name':'globalchat-message-review','version':'1'}})
 send('notifications/initialized',notify=True)
 tools={x['name']:x for x in send('tools/list')['tools']}
 result['skills']=call('list_skills',{})
 result['resources']=send('resources/list')
 try:result['apple']=send('resources/read',{'uri':'od://design-systems/apple/DESIGN.md'})
 except Exception as e:result['appleError']=str(e)
 result['project']=call('create_project',{'name':'GlobalChat message V6 review','id':'globalchat-message-v6','designSystem':'apple','skill':'impeccable-design-polish'})
 # Upload actual PNGs as files, not merely an embedded HTML illustration.
 for width in (320,375,390,414,768):
  name=f'home-{width}.png'
  call('write_file',{'project':'globalchat-message-v6','path':name,'content':base64.b64encode((out/name).read_bytes()).decode(),'encoding':'base64'})
 call('write_file',{'project':'globalchat-message-v6','path':'browser-report.json','content':(out/'browser-report.json').read_text()})
 html='<!doctype html><html><meta charset="utf-8"><title>Actual uni-app H5 screenshots</title><body>'+''.join(f'<section><h2>{w}px</h2><img width="{w}" src="home-{w}.png" alt="Actual H5 screenshot {w}px"></section>' for w in (320,375,390,414,768))+'</body></html>'
 result['artifact']=call('create_artifact',{'project':'globalchat-message-v6','name':'review.html','content':html})
 result['agents']=call('list_agents',{'includeUnavailable':True})
 catalog=payload(result['agents']).get('agents',[])
 available=[a for a in catalog if a.get('available') and a.get('id')]
 print('OPENDESIGN_AGENT_AVAILABILITY '+json.dumps([{'id':a.get('id'),'name':a.get('name'),'available':a.get('available')} for a in catalog],ensure_ascii=False),flush=True)
 configured=os.environ.get('OD_REVIEW_AGENT','').strip()
 if configured:
  if not any(a['id']==configured for a in available):raise RuntimeError('Configured OpenDesign reviewer is unavailable: '+configured)
  agent=configured
 elif len(available)==1:
  agent=available[0]['id']
 else:
  raise RuntimeError('No uniquely available OpenDesign reviewer. Configure an authorized runtime and set repository variable OD_REVIEW_AGENT. Available count: '+str(len(available)))
 result['selectedAgent']=agent
 print('OpenDesign selected reviewer:',agent,flush=True)
 result['startRunSchema']=tools.get('start_run',{}).get('inputSchema',{})
 # Request review using only the configured runtime and synthetic preview data, no credentials injected.
 result['status']='review_requested'
 (out/'opendesign-review.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
 started=call('start_run',{'project':'globalchat-message-v6','skill':'impeccable-design-polish','requestId':str(uuid.uuid4()),'agent':agent,'prompt':'Review the actual five screenshots home-320.png, home-375.png, home-390.png, home-414.png and home-768.png and browser-report.json. Use the attached Apple design system and impeccable-design-polish. Audit typography, spacing, hierarchy, contrast, density, icon consistency, responsive clipping and visual quality. Do not modify screenshots or source, redesign or publish. Provide findings for each viewport, concrete fixes and reasons. Return your actual audit in your final agent message, ending with one standalone line VERDICT: PASS or VERDICT: FAIL. If evidence is insufficient use VERDICT: FAIL. Use synthetic data only.'})
 result['started']=started
 data=payload(started)
 rid=data.get('runId') or data.get('id') or data.get('run_id') or (data.get('run') or {}).get('id')
 if not rid:raise RuntimeError('No runId returned: '+str(data)[:1200])
 while True:
  run=call('get_run',{'runId':rid})
  result['run']=run
  data=payload(run)
  status=data.get('status') or (data.get('run') or {}).get('status')
  if status in ('succeeded','failed','canceled','cancelled'):
   result['status']=status
   result['diagnostics']={k:data.get(k) for k in ('error','errorCode','failureCode','failureDetail','failureAction','message') if data.get(k) is not None}
   message=data.get('agentMessage') or ''
   result['reviewText']=message if isinstance(message,str) else json.dumps(message,ensure_ascii=False)
    verdicts=[line.strip() for line in result['reviewText'].splitlines() if line.strip() in ('VERDICT: PASS','VERDICT: FAIL')]
    result['verdict']='PASS' if status=='succeeded' and verdicts==['VERDICT: PASS'] else 'FAIL_OR_UNVERIFIED'
   result['note']='Run finished; explicit review verdict required.'
   break
  print('OpenDesign run status:',status,flush=True)
  time.sleep(30)
except Exception as e:
 result['status']='failed';result['error']=str(e)
finally:
 signal.alarm(0)
 (out/'opendesign-review.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
 p.terminate()
 try:p.wait(timeout=10)
 except subprocess.TimeoutExpired:p.kill()

# A completed process is not the same as a successful design audit.
summary={k:result.get(k) for k in ('status','verdict','error','diagnostics','note','reviewText')}
print('OPENDESIGN_REVIEW_RESULT '+json.dumps(summary,ensure_ascii=False),flush=True)
if os.environ.get('GITHUB_STEP_SUMMARY'):
 with open(os.environ['GITHUB_STEP_SUMMARY'],'a') as f:
  f.write('## OpenDesign independent visual review\n\n')
  f.write('Status: '+str(result.get('status'))+'; verdict: '+str(result.get('verdict','UNVERIFIED'))+'\n\n')
  f.write('~~~text\n'+json.dumps(summary,ensure_ascii=False,indent=2)+'\n~~~\n')
if result.get('status')!='succeeded' or result.get('verdict')!='PASS':
 raise SystemExit(1)
