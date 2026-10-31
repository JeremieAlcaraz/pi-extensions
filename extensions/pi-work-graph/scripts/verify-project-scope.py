#!/usr/bin/env python3
"""Fixed SDK-profile PTY check. GET-only, isolated child; no owner-session reload."""
import os, pty, select, subprocess, time, json, re, struct, fcntl, termios, sys, tempfile
from pathlib import Path
root = Path(__file__).resolve().parents[5]
cwd = Path.home() / 'tries/ai-chat-sdk-jeremie'
output = Path(sys.argv[1])
if not (cwd / '.git').exists(): raise SystemExit('SDK checkout required')
config = cwd / '.pi/work-graph.json'
before = config.read_bytes()
if json.loads(before).get('mode', 'project') != 'project': raise SystemExit('Explicit federation refused for project recipe')
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 60, 140, 0, 0))
env = dict(os.environ, TERM='xterm-256color', GITEA_LOGIN='Pi-Issues', PI_WORK_GRAPH_METRICS='1')
if env.get('GITEA_URL') or env.get('GITEA_TOKEN'): raise SystemExit('Auth overrides refused')
profile = tempfile.TemporaryDirectory(prefix='wg148-pi-')
env['PI_CODING_AGENT_DIR'] = profile.name
# No owner model credentials/packages in this child, even if a key is misrouted.
for key in list(env):
    if key.endswith(('_API_KEY','_TOKEN','_SECRET')) or key.startswith(('OP_SESSION_','AWS_')) or key=='GOOGLE_APPLICATION_CREDENTIALS': env.pop(key)
Path(profile.name,'settings.json').write_text(json.dumps({'quietStartup':True,'packages':[],'extensions':[]}))
Path(profile.name,'auth.json').write_text('{}')
proc = subprocess.Popen(['pi', '--no-session', '--no-extensions', '--no-mcp', '--no-skills', '--no-prompt-templates', '--no-context-files', '--offline', '-e', str(root/'harness/pi/extensions/pi-work-graph/index.ts')], cwd=cwd, env=env, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
os.close(slave)
buf = b''
def pump(seconds):
    global buf
    end = time.monotonic()+seconds
    while time.monotonic()<end:
        if select.select([master], [], [], .1)[0]:
            try: buf += os.read(master, 65536)
            except OSError: break
        if len(buf)>4*1024*1024: raise RuntimeError('PTY buffer budget exceeded')
def text():
    return re.sub(r'\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))', '', buf.decode('utf-8','replace'))
try:
    pump(4)
    started=time.monotonic();os.write(master,b'/work-graph\r')
    ready=False
    while time.monotonic()-started<40:
        pump(.2)
        if 'Projet · branches liées' in text() and 'éléments chargés' in text(): ready=True;break
    elapsed=(time.monotonic()-started)*1000
    if not ready:
        report={'realPiPty':True,'readyObserved':False,'agentConfigIsolated':True,'followupKeysSent':False,'diagnostics':{key:pattern.lower() in text().lower() for key,pattern in {'extensionLoadError':'Failed to load extension','syntaxError':'SyntaxError','typeError':'TypeError','trustPrompt':'trust','unknownCommand':'unknown command','loading':'Chargement Gitea','oldMode':'Multi-repos','newMode':'Projet'}.items()}}
        with output.open('x') as f: os.chmod(output,0o600);json.dump(report,f,indent=2);f.write('\n')
        print(json.dumps(report));raise SystemExit(1)
    # Search the umbrella explicitly; right arrow expands the selected group.
    os.write(master,b'/');pump(.2)
    for char in b'ai-chat-sdk#40': os.write(master,bytes([char]));pump(.04)
    os.write(master,b'\r');pump(.3);os.write(master,b'\x1b[C');pump(.4)
    # Clear search so the linked branch rows remain visible when expanded.
    os.write(master,b'\x1b');pump(.4)
    plain=text()
    for _ in range(5): os.write(master,b'\x1b');pump(.2)
    pump(1)
    report={'realPiPty':True,'sdkProfile':True,'agentConfigIsolated':True,'readyObserved':ready,'projectLabelObserved':'Projet · branches liées' in plain,'umbrellaReferenceObserved':'ai-chat-sdk#40' in plain,'externalBranchesObserved':all(ref in plain for ref in ['mimihome#34','mimirelation#118','mimijob#36']),'physicalPtyObservationMs':elapsed,'metricsNotificationObserved':'Work Graph metrics' in text(),'configurationBytesPreserved':config.read_bytes()==before,'modelPromptSubmitted':False,'rawTerminalContentStored':False,'ownerProcessReloaded':False}
    with output.open('x') as f: os.chmod(output,0o600);json.dump(report,f,indent=2);f.write('\n')
    print(json.dumps(report))
    if not all(report[k] for k in ['readyObserved','projectLabelObserved','umbrellaReferenceObserved','externalBranchesObserved','metricsNotificationObserved','configurationBytesPreserved']): raise SystemExit(1)
finally:
    proc.terminate()
    try: proc.wait(timeout=5)
    except subprocess.TimeoutExpired: proc.kill();proc.wait()
    os.close(master)
    profile.cleanup()
