import { CommerceError } from '../commerce/types.ts';
import { maxImageBytes } from './storage.ts';
export async function productImageForm(request:Request):Promise<FormData>{
  const maximum=maxImageBytes+65_536;
  const type=request.headers.get('content-type')??'';
  if(!/^multipart\/form-data;.*boundary=/i.test(type))throw new CommerceError('Vui lòng gửi ảnh bằng biểu mẫu tải lên.');
  const length=request.headers.get('content-length');
  if(length&&/^\d+$/.test(length)&&Number(length)>maximum)throw new CommerceError('Ảnh phải có dung lượng tối đa 5 MB.',413);
  const reader=request.body?.getReader();if(!reader)throw new CommerceError('Không tìm thấy ảnh.');
  let size=0;const chunks:Uint8Array[]=[];
  while(true){const{done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maximum){await reader.cancel();throw new CommerceError('Ảnh phải có dung lượng tối đa 5 MB.',413);}chunks.push(value);}
  try{return await new Response(Buffer.concat(chunks),{headers:{'content-type':type}}).formData();}
  catch{throw new CommerceError('Biểu mẫu ảnh không hợp lệ.');}
}
