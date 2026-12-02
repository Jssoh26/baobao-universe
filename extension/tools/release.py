#!/usr/bin/env python3
"""Validate and package a monotonic Xiaobaobao release; no dependency install required.
python release.py PATH_TO_EXTENSION --version 2.1.0 --note 'Changes...' --out RELEASES
Omit --version to reproduce an unchanged, not-yet-published local package.
"""
import argparse,datetime,hashlib,json,pathlib,re,subprocess,zipfile
from zoneinfo import ZoneInfo
p=argparse.ArgumentParser();p.add_argument('source',type=pathlib.Path);p.add_argument('--version');p.add_argument('--note');p.add_argument('--out',type=pathlib.Path,required=True);a=p.parse_args();src=a.source.resolve();mf=src/'manifest.json';m=json.loads(mf.read_text())
def version(v):
 if not re.fullmatch(r'(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)',v):raise ValueError('Use a version such as 2.0.2')
 n=tuple(map(int,v.split('.')))
 if max(n)>65535 or n==(0,0,0):raise ValueError('Invalid Chrome version')
 return n
v=a.version or m['version'];new=version(v)
if a.version and (new<=version(m['version']) or not a.note):raise ValueError('Version must increase and --note is required')
assert m['manifest_version']==3 and set(m['permissions'])=={'activeTab','scripting','storage'}
assert not m.get('host_permissions') and not m.get('content_scripts')
assert set(m['optional_host_permissions'])=={'https://*/*','http://*/*'}
# Network: local AI on loopback, plus the optional Baobao Universe sync endpoint (used only after linking).
SYNC_HOST='https://xobbrvxbbbdokvgfvsga.supabase.co'
assert m['content_security_policy']['extension_pages']==f"script-src 'self'; object-src 'none'; connect-src http://127.0.0.1:43187 {SYNC_HOST}"
assert f"endpoint:'{SYNC_HOST}/functions/v1/pet-sync'" in (src/'settings.js').read_text()
m['web_accessible_resources']=[{'resources':['assets/xiaobaobao-main.webp'],'matches':['http://*/*','https://*/*'],'use_dynamic_url':True}]
assert f"version:'{v}'" in (src/'settings.js').read_text()
assert f'<span class="version">{v}</span>' in (src/'popup.html').read_text()
files=['00-START-HERE.txt','AGENTS.md','STYLE-GUIDE.md','manifest.json','settings.js','background.js','ai.js','life.js','motion.js','themes.js','behavior.js','popup.html','popup.css','popup.js','companion.js','sync.js','icon48.png','icon128.png','assets/xiaobaobao-main.webp','README.md','PRIVACY.md','SECURITY.md','CHANGELOG.md','local-ai/server.mjs','local-ai/README.md','local-ai/START-LOCAL-AI.cmd','local-ai/test-server.mjs','tests/life.cjs','tests/background.cjs','tests/sync.cjs','tools/release.py']
for n in files:
 assert (src/n).is_file(),f'Missing {n}'
 if n.endswith(('.js','.mjs','.cjs')):
  subprocess.run(['node','--check',str(src/n)],check=True,capture_output=True)
  if n not in ['ai.js','sync.js','local-ai/server.mjs'] and not n.startswith(('tests/','local-ai/test-')):
   assert not re.search(r'\b(fetch|XMLHttpRequest|WebSocket|eval|sendBeacon)\s*\(',(src/n).read_text()),f'Unexpected network/dynamic code: {n}'
assert 'https://' not in (src/'popup.html').read_text()
# This exact lossless atlas was compared against the supplied original's visible pixels.
assert hashlib.sha256((src/'assets/xiaobaobao-main.webp').read_bytes()).hexdigest()=='d43003f97b304601eb9473c562e65b037360d788167554f3a4a3d716e078f093','Original atlas changed: revalidate artwork first'
if a.version:
 m['version']=v;m['version_name']=f'Version {new[0]} · {v}'
 c=src/'CHANGELOG.md';stamp=datetime.datetime.now(ZoneInfo('Asia/Singapore')).date();c.write_text(f'# Changelog\n\n## {v} — {stamp}\n- {a.note}\n\n'+c.read_text().removeprefix('# Changelog\n'))
mf.write_text(json.dumps(m,indent=2)+'\n')
a.out.mkdir(parents=True,exist_ok=True);dest=a.out/f'xiaobaobao-extension-v{v}.zip'
with zipfile.ZipFile(dest,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
 for n in sorted(files):
  info=zipfile.ZipInfo(n,date_time=(2026,1,1,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;info.external_attr=0o644<<16;z.writestr(info,(src/n).read_bytes())
digest=hashlib.sha256(dest.read_bytes()).hexdigest();dest.with_suffix('.zip.sha256').write_text(digest+'  '+dest.name+'\n');print(json.dumps({'version':v,'zip':str(dest.resolve()),'sha256':digest,'bytes':dest.stat().st_size,'checks':'syntax, permission/network allowlists, version alignment, original atlas lock, deterministic packaging'}))
