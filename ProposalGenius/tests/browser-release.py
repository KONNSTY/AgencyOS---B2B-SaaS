import json, threading, os, pathlib
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from playwright.sync_api import sync_playwright
root=pathlib.Path(__file__).resolve().parent.parent / 'public'
server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=str(root)))
threading.Thread(target=server.serve_forever,daemon=True).start()
origin=f'http://127.0.0.1:{server.server_port}'
store={}
exports=[]
errors=[]
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or None,headless=True,args=['--no-sandbox'])
 ctx=browser.new_context(accept_downloads=True,viewport={'width':1440,'height':900})
 ctx.add_init_script("""localStorage.setItem('dsgvo_consent_accepted','true');""")
 def route(r):
    u=r.request.url
    if u.endswith('firebase-runtime-config.js'):
      return r.fulfill(content_type='application/javascript',body="window.firebaseConfig={apiKey:'synthetic'};")
    if 'firebase-app-compat.js' in u:
      return r.fulfill(content_type='application/javascript',body="""(()=>{let listen;let user;function make(id){return {uid:id,email:id+'@example.test',getIdToken:async()=>id}};user=make('alice');const auth={get currentUser(){return user},onAuthStateChanged(cb){listen=cb;setTimeout(()=>cb(user),20)},signOut:async()=>{user=null;listen(null)}};window.__switchUser=id=>{user=make(id);listen(user)};window.firebase={apps:[],initializeApp(){this.apps.push({})},auth:()=>auth};firebase.auth.GoogleAuthProvider=function(){};})();""")
    if 'firebase-auth-compat.js' in u:
      return r.fulfill(content_type='application/javascript',body='')
    if not u.startswith(origin):
      if 'tailwindcss.com' in u: return r.fulfill(content_type='application/javascript',body="window.tailwind={};")
      return r.abort()
    if '/api/' in u:
      owner=r.request.headers.get('authorization','').removeprefix('Bearer ')
      path=u[len(origin):].split('?')[0]
      if path=='/api/user/profile':
       return r.fulfill(json={'success':True,'profile':{'isPro':False,'freeProposalsUsedByDocType':{t:1 for o,t in store if o==owner},'agencyName':owner,'agencyEmail':owner+'@example.test'}})
      if path=='/api/proposals': return r.fulfill(json={'proposals':[]})
      if path=='/api/generate':
       d=r.request.post_data_json
       key=(owner,d['documentType'])
       if key in store:return r.fulfill(status=403,json={'message':'Quota reached'})
       d['html']='<h2>QA invoice</h2><p>Saved synthetic content.</p>'
       store[key]=d
       return r.fulfill(json={'success':True,'saved':True,'html':d['html']})
      if path.startswith('/api/private-documents/'):
       d=store.get((owner,path.rsplit('/',1)[1]))
       return r.fulfill(status=200 if d else 404,json={'document':d} if d else {'error':'DOCUMENT_NOT_FOUND'})
      if path=='/api/track-export':
       exports.append(owner)
       return r.fulfill(json={'success':True})
      return r.fulfill(json={})
    return r.continue_()
 ctx.route('**/*',route)
 page=ctx.new_page()
 page.on('pageerror',lambda err: errors.append(str(err)))
 def load():
    page.goto(origin+'/',wait_until='domcontentloaded')
    page.add_style_tag(content='.hidden{display:none!important} .doc-blurred{filter:none!important}')
    page.wait_for_function("typeof currentUser !== 'undefined' && currentUser?.uid==='alice' && currentUserProfile.agencyName==='alice'")
    page.wait_for_function("typeof html2pdf === 'function'")
 load()
 page.select_option('#documentTypeSelect','invoice')
 page.fill('#clientName','Synthetic Client')
 page.fill('#projectGoals','Synthetic QA')
 page.evaluate('handleGenerateProposal()')
 page.wait_for_function("document.getElementById('aiTextContent').textContent.includes('Saved synthetic content.')")
 assert len(store)==1
 load()
 page.select_option('#documentTypeSelect','invoice')
 page.evaluate('reopenPrivateDocument()')
 page.wait_for_function("document.getElementById('aiTextContent').textContent.includes('Saved synthetic content.')")
 assert page.input_value('#clientName')=='Synthetic Client'
 for i in range(2):
    with page.expect_download(timeout=30000) as info:
      page.evaluate('handlePDFExport()')
    download=info.value
    data=pathlib.Path(download.path()).read_bytes()
    assert data.startswith(b'%PDF-') and len(data)>1000
    print('Actual PDF',i+1,len(data),'bytes')
 page.wait_for_function("document.getElementById('exportBtn').disabled===false")
 for _ in range(30):
    if len(exports)==2: break
    page.wait_for_timeout(100)
 assert len(store)==1
 assert exports==['alice','alice'],exports
 page.evaluate("window.__switchUser('bob')")
 page.wait_for_function("currentUser?.uid==='bob' && currentUserProfile.agencyName==='bob'")
 assert 'Saved synthetic content.' not in page.locator('#aiTextContent').text_content()
 page.select_option('#documentTypeSelect','invoice')
 page.evaluate('reopenPrivateDocument()')
 page.wait_for_function("document.getElementById('statusText').textContent.includes('noch kein privates')")
 assert errors==[],errors
 print('Browser: create/reload/reopen/two PDFs/account switch passed; no JS errors')
 browser.close()
server.shutdown()
