import assert from 'node:assert/strict';
import { createServer, type Socket } from 'node:net';
import test from 'node:test';
import { EmailDeliveryError, sendVerificationEmail } from '../../lib/auth/email.ts';

async function smtpFixture(rejectRecipient = false) {
  const messages: string[] = [];
  const recipients: string[] = [];
  const stats = { authenticationAttempts: 0 };
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => undefined);
    socket.write('220 localhost sandbox SMTP\r\n');
    let buffer = '';
    let data = false;
    let message: string[] = [];
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        const boundary = buffer.indexOf('\r\n');
        if (boundary < 0) break;
        const line = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (data) {
          if (line === '.') {
            messages.push(message.join('\r\n'));
            message = []; data = false;
            socket.write('250 accepted sandbox message\r\n');
          } else message.push(line.startsWith('..') ? line.slice(1) : line);
        } else if (/^EHLO /i.test(line)) socket.write('250-localhost\r\n250-AUTH PLAIN\r\n250 SIZE 100000\r\n');
        else if (/^STARTTLS$/i.test(line)) socket.write('454 TLS unavailable in the local refusal fixture\r\n');
        else if (/^AUTH PLAIN /i.test(line)) { stats.authenticationAttempts++; socket.write('235 authenticated sandbox user\r\n'); }
        else if (/^MAIL FROM:/i.test(line)) socket.write('250 sender accepted\r\n');
        else if (/^RCPT TO:/i.test(line)) {
          recipients.push(line);
          socket.write(rejectRecipient ? '550 sandbox rejection\r\n' : '250 recipient accepted\r\n');
        } else if (/^DATA$/i.test(line)) { data = true; socket.write('354 end with dot\r\n'); }
        else if (/^QUIT$/i.test(line)) socket.end('221 goodbye\r\n');
        else socket.write('250 ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No local SMTP port');
  return { messages, recipients, stats, port: address.port, close: async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  } };
}

function configureSandbox(port: number) {
  const values = { OTP_SMTP_HOST: '127.0.0.1', OTP_SMTP_PORT: String(port), OTP_SMTP_USERNAME: 'sandbox', OTP_SMTP_PASSWORD: 'not-a-real-password', OTP_FROM_EMAIL: 'sender@example.test', OTP_FROM_NAME: 'Sandbox OTP', OTP_SMTP_USE_TLS: 'false' };
  const before = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
  Object.assign(process.env, values);
  return () => { for (const name of Object.keys(values)) { if (before[name] === undefined) delete process.env[name]; else process.env[name] = before[name]; } };
}

test('delivers an OTP through a loopback SMTP server to a synthetic recipient', async (t) => {
  const smtp = await smtpFixture();
  const restore = configureSandbox(smtp.port);
  t.after(async () => { restore(); await smtp.close(); });
  await sendVerificationEmail('recipient@example.test', '482651');
  assert.equal(smtp.messages.length, 1);
  assert.deepEqual(smtp.recipients, ['RCPT TO:<recipient@example.test>']);
  assert.match(smtp.messages[0], /From: Sandbox OTP <sender@example\.test>/);
  assert.match(smtp.messages[0], /To: recipient@example\.test/);
  assert.match(smtp.messages[0], /482651/);
});

test('reports SMTP rejection without treating the OTP as delivered', async (t) => {
  const smtp = await smtpFixture(true);
  const restore = configureSandbox(smtp.port);
  t.after(async () => { restore(); await smtp.close(); });
  t.mock.method(console, 'error', () => undefined);
  await assert.rejects(sendVerificationEmail('recipient@example.test', '482651'), EmailDeliveryError);
  assert.equal(smtp.messages.length, 0);
});

test('required SMTP TLS refuses a plaintext-only server before sending authentication or OTP content', async (t) => {
  const smtp = await smtpFixture();
  const restore = configureSandbox(smtp.port);
  process.env.OTP_SMTP_USE_TLS = 'true';
  t.after(async () => { restore(); await smtp.close(); });
  t.mock.method(console, 'error', () => undefined);
  await assert.rejects(sendVerificationEmail('recipient@example.test', '482651'), EmailDeliveryError);
  assert.equal(smtp.stats.authenticationAttempts, 0);
  assert.equal(smtp.recipients.length, 0);
  assert.equal(smtp.messages.length, 0);
});
