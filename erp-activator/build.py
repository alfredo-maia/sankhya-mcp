#!/usr/bin/env python3
"""Build only our classes; proprietary ERP JARs remain compile-only."""
import argparse, hashlib, json, os, shutil, subprocess, re
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('--libs', type=Path, required=True, help='Diretorio com ejb/ e lib/ do ERP')
args = parser.parse_args()
root = Path(__file__).resolve().parent
version = (root/'VERSION').read_text().strip()
if not re.fullmatch(r'\d+\.\d+\.\d+', version): raise SystemExit('VERSION invalida.')
deps = ['ejb/mge-modelcore-4.35b448.jar', 'lib/jape-4.35b448.jar',
        'lib/SankhyaW-extensions.jar', 'lib/sancluster.jar', 'lib/json-20140107.jar',
        'lib/cuckoo.jar', 'lib/javax.ejb.jar', 'lib/sanws-4.35b448.jar', 'lib/jdom-1.0.jar']
paths = [args.libs / name for name in deps]
for path in paths:
    if not path.is_file(): raise SystemExit(f'Biblioteca ausente: {path}')
cp = os.pathsep.join(map(str, paths))
build, dist = root/'build', root/'dist'
if build.exists(): shutil.rmtree(build)
build.mkdir(); dist.mkdir(exist_ok=True)
sources = list((root/'src').rglob('*.java'))
subprocess.run(['javac', '-source', '8', '-target', '8', '-encoding', 'UTF-8', '-cp', cp, '-d', str(build), *map(str, sources)], check=True)
tests = list((root/'test').rglob('*.java'))
if tests:
    testbuild = root/'build-test'
    testbuild.mkdir(exist_ok=True)
    subprocess.run(['javac', '-source', '8', '-target', '8', '-cp', str(build), '-d', str(testbuild), *map(str, tests)], check=True)
    subprocess.run(['java', '-cp', str(build)+os.pathsep+str(testbuild), 'br.com.dm.sankhya.mcp.ActivationTests'], check=True)
artifact = dist/f'dm-mcp-module-activator-{version}.jar'
subprocess.run(['jar', 'cf', str(artifact), '-C', str(build), '.'], check=True)
digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
artifact.with_suffix('.jar.sha256').write_text(f'{digest}  {artifact.name}\n')
(dist/'build-info.json').write_text(json.dumps({'artifact':artifact.name,'version':version,'sha256':digest,'javaTarget':8,
    'compileOnly':{str(p.relative_to(args.libs)): hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}}, indent=2)+'\n')
print(f'BUILD OK: {artifact}\nSHA-256: {digest}')
