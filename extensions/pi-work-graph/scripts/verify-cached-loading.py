#!/usr/bin/env python3
"""Real Pi PTY smoke: cold/memory/R/new-process disk. Private temporary HOME/cache.
GET-only UI path: no C/confirmation Enter, model prompt, raw screen capture or owner reload.
This is one smoke pass, NOT #147 latency certification.
Usage: verify-cached-loading.py NEW_OUTPUT [--agents|--agents-eight]
Sans option : SDK ; --agents : dépôt réel ; --agents-eight : source/config privées,
Git simulé explicitement en lecture seule, vraie Pi et vraie API avec option huit.
"""
import os, pty, select, subprocess, time, json, re, struct, fcntl, termios, sys, tempfile, shutil, hashlib
from pathlib import Path
root = Path(__file__).resolve().parents[5]
owner_home = Path.home()
if len(sys.argv) not in (2, 3) or (len(sys.argv) == 3 and sys.argv[2] not in ('--agents', '--agents-eight')):
    raise SystemExit('Usage: NEW_OUTPUT [--agents|--agents-eight]')
force_eight = len(sys.argv) == 3 and sys.argv[2] == '--agents-eight'
cwd = root if len(sys.argv) == 3 else owner_home / 'tries/ai-chat-sdk-jeremie'
output = Path(sys.argv[1])
if output.exists(): raise SystemExit('New output path required')
if not (cwd / '.git').exists(): raise SystemExit('Project checkout required')
if os.environ.get('GITEA_URL') or os.environ.get('GITEA_TOKEN'): raise SystemExit('Auth overrides refused')
config = cwd / '.pi/work-graph.json'
before = config.read_bytes() if config.exists() else None
tea = Path(os.environ.get('GITEA_CONFIG_PATH', owner_home / '.config/tea/config.yml')).absolute()
if not tea.is_file(): raise SystemExit('Configured Tea source missing')
pi = shutil.which('pi')
if not pi: raise SystemExit('Official Pi executable required')
profile = tempfile.TemporaryDirectory(prefix='wg146-pty-')
home = Path(profile.name, 'home'); home.mkdir(mode=0o700)
agent = Path(profile.name, 'agent'); agent.mkdir(mode=0o700)
for name, value in [('settings.json', {'quietStartup':True,'packages':[],'extensions':[]}), ('auth.json', {})]:
    path = agent / name
    path.write_text(json.dumps(value)); path.chmod(0o600)
env = {key:value for key,value in os.environ.items() if not key.startswith(('PI_', 'OP_SESSION_', 'AWS_')) and not key.endswith(('_API_KEY','_TOKEN','_SECRET')) and key!='GOOGLE_APPLICATION_CREDENTIALS'}
env.update(TERM='xterm-256color', HOME=str(home), PI_CODING_AGENT_DIR=str(agent), GITEA_CONFIG_PATH=str(tea), GITEA_LOGIN='Pi-Issues', PI_WORK_GRAPH_METRICS='1')
entry = root/'harness/pi/extensions/pi-work-graph/index.ts'
source_pins = []
if force_eight:
    remote = subprocess.check_output(['git', '-C', str(root), 'remote', 'get-url', 'origin'], text=True, stderr=subprocess.DEVNULL).strip()
    if remote != 'gitea@host.tailnet.example:jeremiealcaraz/agents.git': raise SystemExit('Unexpected project remote')
    fixture = Path(profile.name, 'project'); (fixture/'.pi').mkdir(parents=True, mode=0o700)
    local = json.loads(before) if before is not None else {}
    if local.get('mode', 'project') != 'project' or any(r != 'jeremiealcaraz/agents' for r in local.get('repositories', [])): raise SystemExit('Unexpected project scope')
    settings = {k:local[k] for k in ('repositories','mode','maxItems','mapping') if k in local}
    settings['readConcurrency'] = 8
    path = fixture/'.pi/work-graph.json'; path.write_text(json.dumps(settings)); path.chmod(0o600)
    source = Path(profile.name, 'source'); (source/'src').mkdir(parents=True, mode=0o700)
    project = root/'harness/pi/extensions/pi-work-graph'
    for relative in ['index.ts','package.json','package-lock.json'] + ['src/'+p.name for p in sorted((project/'src').glob('*.ts'))]:
        data = (project/relative).read_bytes(); dest = source/relative; dest.write_bytes(data); dest.chmod(0o600)
        source_pins.append({'path':relative,'sha256':hashlib.sha256(data).hexdigest()})
    (source/'node_modules').symlink_to(project/'node_modules', target_is_directory=True)
    entry = Path(profile.name, 'entry.ts')
    entry.write_text('import workGraph from '+json.dumps(str(source/'index.ts'))+';\n'
        'export default function(pi){const original=globalThis.fetch;let requests=0;let abort=new AbortController();let timer;\n'
        'globalThis.fetch=async(input,options={})=>{const u=new URL(String(input));if(abort.signal.aborted||++requests>400||(options.method??"GET")!=="GET"||options.redirect!=="error"||u.origin!=="https://host.tailnet.example"||!(u.pathname==="/api/v1/user"||/^\\/api\\/v1\\/repos\\/jeremiealcaraz\\/agents\\/issues(?:\\/[1-9]\\d*(?:\\/(?:dependencies|blocks))?)?$/.test(u.pathname)))throw new Error("PTY_GET_SCOPE");return original(input,{...options,signal:AbortSignal.any([...(options.signal?[options.signal]:[]),abort.signal])});};\n'
        'const exec=async(command,args)=>{if(command==="git"&&JSON.stringify(args)===JSON.stringify(["remote","get-url","origin"])){abort.abort();abort=new AbortController();clearTimeout(timer);requests=0;timer=setTimeout(()=>abort.abort(),30000);timer.unref();return {code:0,stdout:'+json.dumps(remote+'\n')+',stderr:""};}if(command==="git"&&JSON.stringify(args)===JSON.stringify(["rev-parse","--show-toplevel"]))return {code:0,stdout:'+json.dumps(str(fixture)+'\n')+',stderr:""};throw new Error("PTY_GIT_ADAPTER_SCOPE");};\n'
        'pi.on("session_shutdown",()=>{abort.abort();clearTimeout(timer);globalThis.fetch=original;});workGraph({...pi,exec});pi.on("session_start",(_e,ctx)=>ctx.ui.notify("Work Graph eight fixture ready","info"));}\n')
    entry.chmod(0o600)
active = None
report = {'configuredReadConcurrency':8 if force_eight else None,'gitMetadataAdapterSynthetic':force_eight,'sourceManifest':source_pins,'testedProject':'agents' if cwd == root else 'sdk','piVersion':subprocess.check_output([pi, '--version'], text=True).strip(),'columns':420,'rows':60,'realPiPty':True,'agentAndHomeIsolated':True,'personalCacheUsed':False,'modelPromptTextSent':False,'rawTerminalContentStored':False,'ownerProcessReloaded':False,'performanceCertification':False,'phases':[]}

def launch():
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 60, 420, 0, 0))
    proc = subprocess.Popen([pi, '--no-session', '--no-extensions', '--no-mcp', '--no-skills', '--no-prompt-templates', '--no-context-files', '--offline', '-e', str(entry)], cwd=cwd, env=env, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
    os.close(slave)
    return {'proc':proc,'fd':master,'buf':b''}

def pump(p, seconds):
    end = time.monotonic()+seconds
    while time.monotonic()<end:
        if select.select([p['fd']], [], [], .05)[0]:
            try: p['buf'] += os.read(p['fd'], 65536)
            except OSError: break
        if len(p['buf'])>4*1024*1024: raise RuntimeError('PTY budget exceeded')

def text(p):
    return re.sub(r'\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))', '', p['buf'].decode('utf-8','replace'))

def stop(p):
    p['proc'].terminate()
    try: p['proc'].wait(timeout=5)
    except subprocess.TimeoutExpired: p['proc'].kill();p['proc'].wait()
    os.close(p['fd'])

def wait_marker(p, marker, timeout=None):
    if timeout is None: timeout = 31 if force_eight else 40
    start=time.monotonic()
    while time.monotonic()-start<timeout:
        pump(p,.1)
        if marker in text(p): return (time.monotonic()-start)*1000
    raise RuntimeError('Required screen marker absent')

def close_and_measure(p):
    p['buf']=b'';os.write(p['fd'],b'\x03');pump(p,.6)
    compact=text(p).replace('\r','').replace('\n','')
    values=re.findall(r'Work Graph metrics (\{.*?"outcome":"(?:success|error|cancelled)"\})',compact)
    if not values: raise RuntimeError('Metrics notification not parsed')
    data=json.loads(values[-1])
    # Only the numeric-only LoadMetrics schema; no screen or error message stored.
    if set(data)!={'version','elapsedMs','firstUsableRenderMs','freshSnapshotMs','requests','requestErrors','requestDurationMs','maxConcurrency','activeRequests','phases','outcome'}: raise RuntimeError('Unexpected metrics fields')
    if data['outcome']!='success' or data['activeRequests']!=0 or (force_eight and data['requestErrors']!=0): raise RuntimeError('Load not completed successfully')
    return data

def phase(p,name,marker,command=b'/work-graph\r'):
    p['buf']=b'';os.write(p['fd'],command)
    elapsed=wait_marker(p,marker)
    plain=text(p)
    if 'Projet · branches liées' not in plain: raise RuntimeError('Project scope marker absent')
    if force_eight and 'Périmètre partiel' in plain: raise RuntimeError('Partial snapshot refused')
    metrics=close_and_measure(p)
    report['phases'].append({'name':name,'sourceMarkerObserved':True,'projectScopeObserved':True,'physicalPtyObservationMs':elapsed,'metrics':metrics})
    return metrics

try:
    active=launch();pump(active,4)
    if force_eight: wait_marker(active,'Work Graph eight fixture ready',10)
    cold=phase(active,'cold','Gitea · frais')
    if force_eight and cold['maxConcurrency']!=8: raise RuntimeError('Configured eight not exercised')
    warm=phase(active,'fresh-memory','Cache mémoire · frais')
    if warm['requests']!=0 or warm['freshSnapshotMs'] is not None: raise RuntimeError('Warm reopen did network work')
    # Open from memory again, then R. Only after readiness do follow-up keys run.
    active['buf']=b'';os.write(active['fd'],b'/work-graph\r');wait_marker(active,'Cache mémoire · frais')
    active['buf']=b'';os.write(active['fd'],b'R');elapsed=wait_marker(active,'Gitea · frais')
    if force_eight and 'Périmètre partiel' in text(active): raise RuntimeError('Partial refresh refused')
    forced=close_and_measure(active)
    if force_eight and forced['maxConcurrency']!=8: raise RuntimeError('R did not use eight')
    if forced['requests']<2 or forced['freshSnapshotMs'] is None: raise RuntimeError('R did not read graph')
    report['phases'].append({'name':'forced-R','sourceMarkerObserved':True,'physicalPtyObservationMs':elapsed,'metrics':forced})
    stop(active);active=None
    active=launch();pump(active,4)
    if force_eight: wait_marker(active,'Work Graph eight fixture ready',10)
    disk=phase(active,'new-process-disk','Cache disque · frais')
    if disk['requests']!=1 or disk['freshSnapshotMs'] is not None: raise RuntimeError('Disk reuse was not identity-only')
    files=list((home/'.cache/pi-work-graph').glob('*.json'))
    if len(files)!=1 or files[0].stat().st_mode&0o777!=0o600: raise RuntimeError('Private disk record absent')
    if force_eight:
        snapshot=json.loads(files[0].read_bytes())['snapshot']
        if snapshot['complete'] is not True: raise RuntimeError('Partial disk snapshot refused')
        report.update(completeSnapshot=True,items=len(snapshot['items']),relations=len(snapshot['relations']),sourceStillMatches=all(hashlib.sha256((root/'harness/pi/extensions/pi-work-graph'/p['path']).read_bytes()).hexdigest()==p['sha256'] for p in source_pins))
        if not report['sourceStillMatches']: raise RuntimeError('Owner source changed during fixture')
    report.update(success=True,configurationBytesPreserved=(config.read_bytes() if config.exists() else None)==before,temporaryDiskRecordPrivate=True)
except Exception as error:
    # Never emit exception messages or raw terminal buffers.
    report.update(success=False,safeFailureType=type(error).__name__,followupStopped=True)
finally:
    if active: stop(active)
    profile.cleanup()
    report['temporaryHomeDeleted']=not Path(profile.name).exists()
    with output.open('x') as f:
        os.chmod(output,0o600);json.dump(report,f,indent=2);f.write('\n')
    print(json.dumps(report))
if not report.get('success') or not report.get('configurationBytesPreserved'): raise SystemExit(1)
