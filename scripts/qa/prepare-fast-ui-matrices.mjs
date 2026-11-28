import fs from 'node:fs';
const source=fs.readFileSync('scripts/qa/browser-fast-ui-matrix.mjs','utf8');
const viewports=[[1440,900],[1920,1080],[768,1024],[390,844]];
for(const theme of ['dark','light'])for(const [width,height] of viewports){
 const script=source.replace("const targetTheme='dark'",'const targetTheme='+JSON.stringify(theme)).replace('[[1440,900],[1920,1080],[768,1024],[390,844]]',JSON.stringify([[width,height]]));
 fs.writeFileSync('.qa-private/fast-final-'+theme+'-'+width+'.mjs',script);
}
fs.writeFileSync('.qa-private/fast-final-en-1440.mjs',source.replace("const targetLocale='vi'","const targetLocale='en'").replace('[[1440,900],[1920,1080],[768,1024],[390,844]]','[[1440,900]]'));
console.log('Prepared nine bounded matrices from current source; no credentials copied.');
