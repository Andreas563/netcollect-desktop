import json
src=open('index.src.html',encoding='utf-8').read()
tpl={'core':open('scripts/core.py',encoding='utf-8').read(),'sessions':open('scripts/create_sessions.py',encoding='utf-8').read(),'scan':open('scripts/scan.ps1',encoding='utf-8').read()}
vendors=open('vendors.js',encoding='utf-8').read().replace("if (typeof module !== 'undefined') module.exports = VendorX;","")
parser=vendors+open('parser.js',encoding='utf-8').read().replace("if (typeof module !== 'undefined') module.exports = Parser;","").replace("if (typeof module !== 'undefined') globalThis.VendorX ||= require('./vendors.js');\n","")
import os
# MAC vendor table: generated from the IEEE registry by tools/gen_oui.py (CI does this on every build)
oui=open('oui-data.js',encoding='utf-8').read() if os.path.exists('oui-data.js') else "const OUI_DATA = '';\n"
app=oui+'\n'.join(open(f,encoding='utf-8').read() for f in ['xcli.js','app1.js','icons.js','oui.js','models.js','faceplates-data.js','faceplate.js','devices.js','look.js','stp.js','l3.js','push.js','stats.js','fw.js','changes.js','wizard.js','suggest.js','baseline.js','pdf.js','report.js','ai.js','cfgdiff.js','history.js','alerts.js','drawio-stencils.js','drawio.js','netbox.js','back.js','app2.js','app4.js','app3.js','update.js','desktop.js'])
t='const TPL = '+json.dumps(tpl).replace('</','<\\/')+';'
out=src.replace('/*PARSER*/',parser).replace('/*TEMPLATES*/',t).replace('/*APP*/',app)
import sys,os
dst=sys.argv[1] if len(sys.argv)>1 else os.path.join('dist','NETCOLLECT.html')
os.makedirs(os.path.dirname(dst) or '.',exist_ok=True)
open(dst,'w',encoding='utf-8',newline='\n').write(out)
print(len(out))
