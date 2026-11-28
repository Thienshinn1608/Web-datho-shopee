import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {normalizeProductImage,localProductImageStorage,maxImageBytes} from '../../lib/media/storage.ts';
import {passwordChange,profileName} from '../../lib/auth/profile.ts';
test('image ingestion decodes real formats, strips metadata and normalizes bounded dimensions',async()=>{
 const source=await sharp({create:{width:3000,height:2000,channels:3,background:'orange'}}).jpeg().withMetadata().toBuffer();
 const normalized=await normalizeProductImage(source,'image/jpeg');assert.equal(normalized.width,2400);assert.equal(normalized.height,1600);
 const metadata=await sharp(normalized.bytes).metadata();assert.equal(metadata.format,'webp');assert.equal(metadata.exif,undefined);
 await assert.rejects(normalizeProductImage(source,'image/png'));await assert.rejects(normalizeProductImage(Buffer.from('<svg/>'),'image/svg+xml'));
 await assert.rejects(normalizeProductImage(new Uint8Array(maxImageBytes+1),'image/png'));await assert.rejects(normalizeProductImage(Buffer.from('not an image'),'image/png'));
});
test('local image adapter uses generated keys and rejects caller paths',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'thienstore-media-test-'));t.after(()=>rm(directory,{recursive:true,force:true}));const storage=localProductImageStorage(directory);
 const key=await storage.put(Buffer.from('fixture'));assert.match(key,/^[a-f0-9]{32}\.webp$/);assert.equal((await storage.read(key)).toString(),'fixture');
 assert.throws(()=>storage.read('../secret'));await assert.rejects(storage.remove('../secret'));await storage.remove(key);await assert.rejects(storage.read(key));
});
test('profile and password validation preserve strong requirements and confirmation',()=>{
 assert.equal(profileName('  Tên khách hàng '),'Tên khách hàng');assert.throws(()=>profileName('a'));
 assert.throws(()=>passwordChange({currentPassword:'old',password:'weak',passwordConfirmation:'weak'}));
 assert.throws(()=>passwordChange({currentPassword:'old',password:'Strong-password-123!',passwordConfirmation:'other'}));
 assert.equal(passwordChange({currentPassword:'old',password:'Strong-password-123!',passwordConfirmation:'Strong-password-123!'}).password,'Strong-password-123!');
});
