export class TranslationProviderError extends Error{
  readonly code:string;readonly retryable:boolean;
  constructor(code:string,retryable=false){super('Translation provider unavailable.');this.name='TranslationProviderError';this.code=code;this.retryable=retryable;}
}
type Environment=Readonly<Record<string,string|undefined>>;
function setting(environment:Environment,key:string,fallback:number,min:number,max:number){const value=Number(environment[key]??fallback);return Number.isInteger(value)&&value>=min&&value<=max?value:fallback;}
export function translationOptions(environment:Environment=process.env){
  return {targets:['en'] as const,configured:environment.TRANSLATION_ENABLED!=='false',provider:'mymemory' as const,
    dailyLimit:setting(environment,'MYMEMORY_DAILY_CHARACTER_LIMIT',4500,1,5000),
    intervalMs:setting(environment,'MYMEMORY_MIN_INTERVAL_MS',1100,1000,60000),
    timeoutMs:setting(environment,'MYMEMORY_TIMEOUT_MS',12000,1000,30000)};
}
export type TranslationSegment={text:string;translate:boolean};
/** MyMemory's limit is bytes, not UTF-16 characters. Preserve whitespace and paragraph boundaries. */
export function splitTranslationText(text:string,maxBytes=480):TranslationSegment[]{
  if(!Number.isInteger(maxBytes)||maxBytes<4||maxBytes>500)throw new TranslationProviderError('invalid_configuration');
  const result:TranslationSegment[]=[];
  const bytes=(value:string)=>new TextEncoder().encode(value).length;
  for(const line of text.split(/(\r\n|\n|\r)/u)){
    let remaining=line;
    while(remaining){
      const whitespace=remaining.match(/^\s+/u)?.[0];
      if(whitespace){result.push({text:whitespace,translate:false});remaining=remaining.slice(whitespace.length);continue;}
      let end=0,lastSpace=-1,size=0;
      for(const char of remaining){const length=bytes(char);if(size+length>maxBytes)break;size+=length;end+=char.length;if(/\s/u.test(char))lastSpace=end-char.length;}
      if(end<remaining.length&&lastSpace>0)end=lastSpace;
      const chunk=remaining.slice(0,end);const trimmed=chunk.trimEnd();
      if(trimmed)result.push({text:trimmed,translate:true});
      if(trimmed.length<chunk.length)result.push({text:chunk.slice(trimmed.length),translate:false});
      remaining=remaining.slice(end);
    }
  }
  return result;
}
export function containsSensitiveTranslationText(text:string){
  return /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu.test(text)
    || /(?:password|username|otp|mật khẩu|tên đăng nhập)\s*[:=]\s*\S+/iu.test(text)
    || /(?:^|[^\d])(?:\+?\d[ .-]?){9,15}(?:$|[^\d])/u.test(text);
}
function decodeEntities(text:string){return text.replace(/&(?:amp|lt|gt|quot|apos|#39);/g,entity=>({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&apos;':"'",'&#39;':"'"})[entity]??entity);}
/** Input is an allowlisted PUBLIC product text segment. Never accepts account deliveries or customer objects. */
export async function translateProductSegment(text:string,options:{environment?:Environment;fetch?:typeof fetch}={}):Promise<string>{
  const config=translationOptions(options.environment);
  if(!config.configured)throw new TranslationProviderError('not_configured');
  if(!text.trim()||new TextEncoder().encode(text).length>500)throw new TranslationProviderError('segment_too_long');
  if(containsSensitiveTranslationText(text))throw new TranslationProviderError('sensitive_content');
  const url=new URL('https://api.mymemory.translated.net/get');url.searchParams.set('q',text);url.searchParams.set('langpair','vi|en');
  let response:Response;
  try{response=await(options.fetch??fetch)(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(config.timeoutMs)});}
  catch{throw new TranslationProviderError('provider_unavailable',true);}
  if(response.status===429)throw new TranslationProviderError('rate_limited',true);
  if(!response.ok)throw new TranslationProviderError('provider_unavailable',response.status>=500);
  let body:{responseStatus?:number|string;quotaFinished?:boolean;responseData?:{translatedText?:unknown}};
  try{body=await response.json();}catch{throw new TranslationProviderError('invalid_response');}
  if(body.quotaFinished||Number(body.responseStatus)===403)throw new TranslationProviderError('quota_exceeded');
  if(Number(body.responseStatus)!==200)throw new TranslationProviderError('provider_rejected',Number(body.responseStatus)>=500);
  const value=body.responseData?.translatedText;
  if(typeof value!=='string'||!value.trim()||value.length>4000||/MYMEMORY WARNING|QUERY LENGTH LIMIT EXCEEDED/i.test(value))throw new TranslationProviderError('invalid_response');
  return decodeEntities(value).trim();
}