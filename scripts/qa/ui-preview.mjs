import { startSandbox } from './sandbox.mjs';

// Dedicated dev output, temporary customer data, loopback SMTP and non-payable SePay fixtures.
// It shares no .next/dev lock or persistent database with the owner's preview.
const development = !process.argv.includes('--production');
process.env.QA_BUILD_DIR ||= development ? '.next/ui-preview' : '.next';
const sandbox = await startSandbox({development,port:Number(process.env.QA_UI_PORT || 3112)});
console.log(JSON.stringify({baseUrl:sandbox.baseUrl,controlUrl:sandbox.controlUrl,mode:development?'ISOLATED_DEVELOPMENT_POSTGRES_TLS':'ISOLATED_PRODUCTION_POSTGRES_TLS',realPayments:false}));
let stopping = false;
const stop = async () => {
  if (stopping) return; stopping = true;
  console.log(JSON.stringify(await sandbox.stop()));
  process.exit(0);
};
process.on('SIGINT',stop); process.on('SIGTERM',stop);
process.stdin.resume(); process.stdin.once('data',stop);
