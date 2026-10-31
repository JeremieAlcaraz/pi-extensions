#!/usr/bin/env python3
"""Recette Pi/Powerline réels en PTY, graphe synthétique, sans réseau ni modèle.
Usage : python3 scripts/verify-issue-prompt.py /tmp/preuve-152.json [--vim]
Le fixture remplace uniquement l'acquisition Gitea ; overlay, touches, éditeur,
Powerline et template utilisent les sources réelles. Aucun transcript brut sauvé.
"""
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import struct
import subprocess
import sys
import tempfile
import termios
import time

ROOT = Path(__file__).resolve().parents[5]
OUTPUT = Path(sys.argv[1])
WITH_VIM = '--vim' in sys.argv[2:]
if OUTPUT.exists():
    raise SystemExit('Refus : preuve déjà présente')

with tempfile.TemporaryDirectory(prefix='pi-issue-prompt-') as tmp:
    directory = Path(tmp)
    observations = directory / 'observations.json'
    probe = directory / 'probe.ts'
    # Le garde de sortie modèle est uniquement une sécurité du collecteur.
    probe.write_text('''
import {writeFileSync} from 'node:fs';
import powerline from POWERLINE;
import vim from VIM;
import workGraph from WORKGRAPH;
import {demoSnapshot} from DEMO;
export default function(pi) {
  let agentStarts=0;
  const records=[];
  pi.on('before_agent_start',()=>{agentStarts++;throw Error('Recette sans modèle');});
  powerline(pi);
  if (VIM_ENABLED) vim(pi);
  const context=ctx=>({...ctx,ui:{...ctx.ui,custom:(create,options)=>ctx.ui.custom((...args)=>{
    const panel=create(...args);
    panel.setLoadView=()=>{}; // acquisition remplacée, pas le cycle de l’overlay
    panel.setSnapshot({...demoSnapshot(),project:'Recette prompt'});
    panel.state.expanded=['demo/agents#100','demo/api#52'];
    panel.state.selected='demo/api#56';
    return panel;
  },options)}});
  workGraph({...pi,
    exec:async()=>({code:1,stdout:'',stderr:''}), // zéro transport Gitea
    registerCommand:(name,command)=>pi.registerCommand(name,{...command,handler:(args,ctx)=>command.handler(args,context(ctx))}),
    registerShortcut:(key,shortcut)=>pi.registerShortcut(key,{...shortcut,handler:ctx=>shortcut.handler(context(ctx))}),
  });
  pi.registerShortcut('ctrl+alt+y',{description:'Sonder la recette locale',handler:ctx=>{
    const text=ctx.ui.getEditorText();
    const expected=EXPECTED;
    records.push({nativeIssueTemplate:pi.getCommands().some(command=>command.name==='issue'&&command.source==='prompt'),fullPrompt:text===expected,editedPrompt:text===expected+' ajout',draftPreserved:text==='brouillon à conserver',empty:text==='',customEditor:!!ctx.ui.getEditorComponent(),promptMode:ctx.ui.getEditorComponent()?.canInsertPrompt?.()===true,agentStarts});
    writeFileSync(OBSERVATIONS,JSON.stringify(records),{mode:0o600});
  }});
}
'''.replace('POWERLINE', json.dumps(str(ROOT/'harness/pi/extensions/pi-powerline-footer/index.ts')))
    .replace('VIM_ENABLED', 'true' if WITH_VIM else 'false')
    .replace('VIM', json.dumps(str(ROOT/'harness/pi/packages/pi-vim/index.ts')))
    .replace('WORKGRAPH', json.dumps(str(ROOT/'harness/pi/extensions/pi-work-graph/index.ts')))
    .replace('DEMO', json.dumps(str(ROOT/'harness/pi/extensions/pi-work-graph/src/demo.ts')))
    .replace('OBSERVATIONS', json.dumps(str(observations)))
    .replace('EXPECTED', json.dumps("Pourrais-tu me rappeler issue demo/api#56 stp, son objectif (le pourquoi), les fichiers que tu vas toucher avec le scope, si c'est bien isolé, les bénéfices attendus, et les tests que tu comptes faire stp", ensure_ascii=False)))
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 110, 0, 0))
    env = dict(os.environ, TERM='xterm-256color')
    proc = subprocess.Popen(['pi','--no-session','--no-extensions','--no-mcp','--no-skills','--no-prompt-templates','--no-context-files','--offline','--prompt-template',str(ROOT/'harness/pi/prompts/issue.md'),'-e',str(probe)], cwd=ROOT, env=env, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)
    os.close(slave)
    terminal = bytearray()
    def pump(seconds):
        end=time.monotonic()+seconds
        while time.monotonic()<end:
            if select.select([master],[],[],.1)[0]:
                try: terminal.extend(os.read(master,65536))
                except OSError: break
            if len(terminal)>4*1024*1024: raise RuntimeError('Borne PTY dépassée')
    def send(data, wait=.5):
        os.write(master,data.encode() if isinstance(data,str) else data)
        pump(wait)
    def observe():
        previous=len(json.loads(observations.read_text())) if observations.exists() else 0
        send(b'\x1b[121;7u',.4) # ctrl+alt+y via protocole clavier Kitty
        rows=json.loads(observations.read_text()) if observations.exists() else []
        if len(rows)!=previous+1: raise RuntimeError('Sonde clavier non reçue')
        return rows[-1]
    try:
        pump(5)
        baseline=observe()
        send('/work-graph\r',1)
        if 'Recette prompt' not in terminal.decode('utf8','replace'): raise RuntimeError('Overlay non observé')
        send('p',1)
        inserted=observe()
        send(' ajout')
        edited=observe()
        send(b'\x03') # vider le brouillon sans soumission
        send('brouillon à conserver')
        send(b'\x1b[119;6u',1) # ctrl+shift+w, ouvrir au-dessus du brouillon
        send('p')
        send(b'\x03') # fermer le panneau
        preserved=observe()
        send(b'\x03')
        send('/bash-mode on\r',1)
        shell=observe()
        send(b'\x1b[119;6u',1)
        send('p')
        shell_refusal='Insertion refusée' in terminal.decode('utf8','replace')
        send(b'\x03')
        refused=observe()
        send(b'\x1b[98;6u',1) # ctrl+shift+b, quitter le mode shell sans commande
        restored=observe()
        # Vérifier aussi la réouverture/le focus et un deuxième cycle complet.
        send('/work-graph\r',1)
        send('P',1)
        reopened=observe()
        checks={
            'nativeIssueTemplateDiscovered':baseline['nativeIssueTemplate'],
            'powerlinePromptGuard':baseline['customEditor'] and baseline['promptMode'],
            'fullPromptInserted':inserted['fullPrompt'],
            'editableAfterOverlay':edited['editedPrompt'],
            'draftPreserved':preserved['draftPreserved'],
            'shellModeConfirmed':not shell['promptMode'],
            'shellInsertionRefused':shell_refusal and refused['empty'] and not refused['promptMode'],
            'promptModeRestored':restored['promptMode'],
            'reopenedAndInserted':reopened['fullPrompt'],
            'noModelStart':all(row['agentStarts']==0 for row in json.loads(observations.read_text())),
        }
        report={'realPiPty':True,'realPowerlineEditor':not WITH_VIM,'realVimEditor':WITH_VIM,'powerlineLoaded':True,'syntheticGraph':True,'giteaRequests':0,'rawTerminalContentStored':False,'checks':checks,'passed':all(checks.values())}
        with OUTPUT.open('x') as stream:
            os.chmod(OUTPUT,0o600)
            json.dump(report,stream,indent=2,ensure_ascii=False)
            stream.write('\n')
        print(json.dumps(report,ensure_ascii=False))
        if not report['passed']: raise SystemExit(1)
    finally:
        proc.terminate()
        try: proc.wait(timeout=5)
        except subprocess.TimeoutExpired: proc.kill();proc.wait()
        os.close(master)
