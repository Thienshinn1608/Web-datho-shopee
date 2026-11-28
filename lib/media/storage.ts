import { mkdir,readFile,writeFile,unlink } from 'node:fs/promises';
import { resolve,join } from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { CommerceError } from '../commerce/types.ts';
export const maxImageBytes = 5 * 1024 * 1024;
const allowed = new Map([['jpeg','image/jpeg'],['png','image/png'],['webp','image/webp']]);
export async function normalizeProductImage(bytes: Uint8Array,mime: string) {
  if (!bytes.byteLength || bytes.byteLength>maxImageBytes) throw new CommerceError('Ảnh phải có dung lượng tối đa 5 MB.',413);
  try {
    const image = sharp(bytes,{limitInputPixels:32_000_000,failOn:'warning'});
    const metadata = await image.metadata();
    if (!metadata.format || allowed.get(metadata.format)!==mime || !metadata.width || !metadata.height || (metadata.pages??1)>1) throw new Error('Unsupported image');
    const result = await image.rotate().resize({width:2400,height:2400,fit:'inside',withoutEnlargement:true}).webp({quality:86}).toBuffer({resolveWithObject:true});
    if (result.data.byteLength>maxImageBytes) throw new Error('Image too large');
    return {bytes:result.data,width:result.info.width,height:result.info.height};
  } catch { throw new CommerceError('Ảnh không hợp lệ. Chỉ hỗ trợ JPEG, PNG hoặc WebP tĩnh.'); }
}
export interface ProductImageStorage { put(bytes:Uint8Array):Promise<string>; read(key:string):Promise<Buffer>; remove(key:string):Promise<void>; }
// Generated opaque keys only. The adapter can be replaced with object storage
// without changing product IDs, public URLs or database ownership checks.
export function localProductImageStorage(directory = process.env.PRODUCT_MEDIA_DIR || join(process.env.DATA_DIR || join(process.cwd(),'data'),'product-media')):ProductImageStorage {
  const root = resolve(directory);
  function path(key:string) {
    if (!/^[a-f0-9]{32}\.webp$/.test(key)) throw new CommerceError('Mã ảnh không hợp lệ.');
    return join(root,key);
  }
  return {
    async put(bytes) {const key=randomUUID().replaceAll('-','')+'.webp';await mkdir(root,{recursive:true});await writeFile(path(key),bytes,{flag:'wx',mode:0o600});return key;},
    read(key) {return readFile(path(key));},
    async remove(key) {try {await unlink(path(key));}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}},
  };
}
