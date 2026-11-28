import json, subprocess, pathlib, base64, time
out=pathlib.Path('design-v3/.app/message-evidence')
result={'status':'not_completed','kind':'OpenDesign MCP','note':'Independent model review must return a completed review; import alone is not approval.'}
p=subprocess.Popen(['docker','exec','-i','gc-message-od','node','apps/daemon/dist/cli.js','mcp','--daemon-url','http://127.0.0.1:7456'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True,bufsize=1)
seq=0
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
 result['project']=call('create_project',{'name':'GlobalChat message V6 review','id':'globalchat-message-v6'})
 png=base64.b64encode((out/'home-390.png').read_bytes()).decode()
 html='<!doctype html><html><meta charset="utf-8"><title>Actual uni-app H5 screenshot</title><body><img width="390" alt="390px H5 screenshot" src="data:image/png;base64,'+png+'"></body></html>'
 result['artifact']=call('create_artifact',{'project':'globalchat-message-v6','name':'review.html','content':html})
 result['agents']=call('list_agents',{})
 result['startRunSchema']=tools.get('start_run',{}).get('inputSchema',{})
 # Do not guess agent IDs or submit to an unauthorized model. Record missing runtime authorization.
 result['status']='artifact_imported_review_not_verified'
 result['note']='Actual compiled screenshot imported into OpenDesign. No authorized reviewer was configured in this CI job; independent model review is not passed.'
except Exception as e:
 result['status']='failed';result['error']=str(e)
finally:
 (out/'opendesign-review.json').write_text(json.dumps(result,ensure_ascii=False,indent=2))
 p.terminate()
 try:p.wait(timeout=10)
 except subprocess.TimeoutExpired:p.kill()
