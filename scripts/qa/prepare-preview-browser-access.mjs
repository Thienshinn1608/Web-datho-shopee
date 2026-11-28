import {mkdir,writeFile} from 'node:fs/promises';
import {adminPassword,testPassword} from './sandbox.mjs';

// Synthetic disposable-preview accounts only. Never emits passwords to stdout.
const code=`async (page) => {
 const base='http://127.0.0.1:3000';
 await page.setViewportSize({width:1440,height:900});
 await page.context().clearCookies();
 await page.goto(base+'/dang-nhap?next=%2Fthong-tin-tai-khoan',{waitUntil:'networkidle'});
 await page.locator('#auth-identifier').fill('layout-user@example.test');
 await page.locator('#auth-password').fill(${JSON.stringify(testPassword)});
 const customerResponse=page.waitForResponse(r=>r.url().endsWith('/api/user/login')&&r.request().method()==='POST');
 await page.locator('form.customer-auth-form button[type=submit], form.customer-auth-form .auth-submit').click();
 const customerStatus=(await customerResponse).status();
 await page.waitForURL('**/thong-tin-tai-khoan');
 await page.locator('h1').waitFor();
 await page.goto(base+'/admin/login',{waitUntil:'networkidle'});
 await page.locator('#admin-username').fill('sandbox-admin');
 await page.locator('#admin-password').fill(${JSON.stringify(adminPassword)});
 const adminResponse=page.waitForResponse(r=>r.url().endsWith('/api/admin/login')&&r.request().method()==='POST');
 await page.locator('form.customer-auth-form .auth-submit').click();
 const adminStatus=(await adminResponse).status();
 await page.waitForURL(base+'/admin');
 await page.locator('h1').waitFor();
 return {customer:{status:customerStatus,protectedRoute:'/thong-tin-tai-khoan'},admin:{status:adminStatus,protectedRoute:'/admin'},scope:'synthetic development preview',passwordsLogged:false};
}`;
await mkdir('.qa-private',{recursive:true});
await writeFile('.qa-private/preview-browser-access.mjs',code+'\n',{mode:0o600});
console.log('Prepared ignored synthetic browser login helper. No passwords printed.');
