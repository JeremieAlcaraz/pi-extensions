#!/usr/bin/env python3
"""Recette Pi réelle en PTY isolé : aucune invite modèle, aucune mutation Gitea."""
import os, pty, select, subprocess, time, json, re, struct, fcntl, termios, sys
from pathlib import Path

root = Path(__file__).resolve().parents[5]
output = Path(sys.argv[1])
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 110, 0, 0))
env = dict(os.environ, TERM='xterm-256color', GITEA_LOGIN='Pi-Issues', PI_WORK_GRAPH_METRICS='1')
if env.get('GITEA_TOKEN') or env.get('GITEA_URL'):
    raise SystemExit('Refused auth overrides')
proc = subprocess.Popen(['pi', '--no-session', '--no-extensions', '--no-mcp', '--no-skills', '--no-prompt-templates', '--no-context-files', '--offline', '-e', str(root/'harness/pi/extensions/pi-work-graph/index.ts')], cwd=root, env=env, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
os.close(slave)
buf = b''
def pump(seconds):
    global buf
    end = time.monotonic()+seconds
    while time.monotonic()<end:
        if select.select([master], [], [], .1)[0]:
            try: buf += os.read(master, 65536)
            except OSError: break
        if len(buf)>4*1024*1024: raise RuntimeError('Bounded PTY buffer exceeded')
def text():
    return re.sub(r'\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07]*(?:\x07|\x1b\\))', '', buf.decode('utf-8', 'replace'))
try:
    pump(4)
    started = time.monotonic()
    os.write(master, b'/work-graph\r')
    # Since #141 the complete scope line is deliberately hidden until ?.
    pump(.3)
    os.write(master, b'?')
    ready = False
    while time.monotonic()-started<45:
        pump(.2)
        if 'Périmètre chargé' in text(): ready=True; break
    elapsed=(time.monotonic()-started)*1000
    pump(1)
    for _ in range(5): os.write(master,b'\x1b');pump(.3)
    pump(2)
    plain=text()
    report={'realPiPty':True,'columns':110,'rows':40,'readyObserved':ready,'physicalPtyObservationMs':elapsed,'metricsNotificationObserved':'Work Graph metrics' in plain,'numericMetricsObserved':'freshSnapshotMs' in plain,'modelPromptSubmitted':False,'giteaMutationInvoked':False,'rawTerminalContentStored':False}
    with output.open('x') as f: os.chmod(output,0o600);json.dump(report,f,indent=2);f.write('\n')
    print(json.dumps(report))
    if not ready or not report['metricsNotificationObserved']: raise SystemExit(1)
finally:
    proc.terminate()
    try: proc.wait(timeout=5)
    except subprocess.TimeoutExpired: proc.kill();proc.wait()
    os.close(master)
