import json, subprocess, pathlib, base64, time, uuid, signal
out=pathlib.Path('design-v3/.app/message-evidence')
result={'status':'not_completed','kind':'OpenDesign MCP','note':'Independent model review must return a completed review; import alone is not approval.'}
p=subprocess.Popen(['docker','exec','-i','gc-message-od','node','apps/daemon/dist/cli.js','mcp','--daemon-url','http://127.0.0.1:7456'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
seq=0
def timed_out(signum, frame): raise TimeoutError('OpenDesign review exceeded the time budget')
signal.signal(signal.SIGALRM, timed_out)
signal.alarm(240)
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
 png=base64.b64encode((out/'home-390.png').read_bytes()).decode()
 html='<!doctype html><html><meta charset="utf-8"><title>Actual uni-app H5 screenshot</title><body><img width="390" alt="390px H5 screenshot" src="data:image/png;base64,'+png+'"></body></html>'
 result['artifact']=call('create_artifact',{'project':'globalchat-message-v6','name':'review.html','content':html})
 result['agents']=call('list_agents',{})
 result['startRunSchema']=tools.get('start_run',{}).get('inputSchema',{})
 # Request review using only the configured runtime and synthetic preview data, no credentials injected.
 result['status']='review_requested'
 (out/'opendesign-review.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
 started=call('start_run',{'project':'globalchat-message-v6','skill':'impeccable-design-polish','requestId':str(uuid.uuid4()),'prompt':'Review review.html, which contains the actual 390px uni-app H5 screenshot using synthetic demonstration data. Apply Apple design system and impeccable-design-polish. Audit typography, spacing, hierarchy, contrast, density and icon consistency. Do not redesign, do not publish, do not change code. Return a specific critique and pass/fail recommendation.'})
 result['started']=started
 data=payload(started)
 rid=data.get('runId') or data.get('run_id') or (data.get('run') or {}).get('id')
 if not rid:raise RuntimeError('No runId returned: '+str(data)[:1200])
 while True:
  run=call('get_run',{'runId':rid})
  result['run']=run
  data=payload(run)
  status=data.get('status') or (data.get('run') or {}).get('status')
  if status in ('succeeded','failed','canceled','cancelled'):
   result['status']=status
   result['note']='Run completed; inspect the returned critique before visual approval.' if status=='succeeded' else 'Independent review not passed.'
   break
  time.sleep(4)
except Exception as e:
 result['status']='failed';result['error']=str(e)
finally:
 signal.alarm(0)
 (out/'opendesign-review.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
 p.terminate()
 try:p.wait(timeout=10)
 except subprocess.TimeoutExpired:p.kill()
