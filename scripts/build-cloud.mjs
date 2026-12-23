import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,readdirSync,cpSync,rmSync} from 'node:fs';
import {resolve,dirname,relative,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const manifest=resolve(root,'.openai/hosting.json');
const hosting=JSON.parse(readFileSync(manifest,'utf8'));
if(!hosting.project_id||hosting.d1!=='DB'||hosting.r2!=='BUCKET')throw Error('A valid Sites deployment manifest with DB and BUCKET is required.');
execFileSync('npm',['--prefix','frontend','run','build'],{cwd:root,stdio:'inherit',env:{...process.env,VITE_NEXCHAT_TRANSPORT:'sync'}});
const input=resolve(root,'frontend/dist'),output=resolve(root,'dist');
rmSync(output,{recursive:true,force:true});mkdirSync(resolve(output,'server'),{recursive:true});mkdirSync(resolve(output,'.openai'),{recursive:true});
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.json':'application/json'};
const assets={};
function collect(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){const file=resolve(dir,entry.name);if(entry.isDirectory())collect(file);else{const type=mime[extname(file)];if(!type)throw Error('Unexpected non-text asset: '+file);assets['/'+relative(input,file).split('\\').join('/')]={type,body:readFileSync(file,'utf8')};}}}
collect(input);if(!assets['/index.html'])throw Error('Missing index.html');
writeFileSync(resolve(output,'server/index.js'),readFileSync(resolve(root,'cloud/worker.mjs'),'utf8')+'\nconst BUILD_ASSETS = '+JSON.stringify(assets)+';\n');
cpSync(manifest,resolve(output,'.openai/hosting.json'));cpSync(resolve(root,'drizzle'),resolve(output,'drizzle'),{recursive:true});
console.log('Cloud deployment prepared with '+Object.keys(assets).length+' assets and SQL migrations.');
