export function notificationWorkerOptions(environment: Readonly<Record<string,string|undefined>>=process.env) {
  const enabled=environment.NOTIFICATION_WORKER_ENABLED??'false';
  if(!['true','false'].includes(enabled))throw new Error('NOTIFICATION_WORKER_ENABLED must be true or false.');
  const raw=environment.NOTIFICATION_BATCH_SIZE??'25';
  if(!/^[0-9]{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>100)throw new Error('NOTIFICATION_BATCH_SIZE must be between 1 and 100.');
  return {enabled:enabled==='true',batchSize:Number(raw),emailEnabled:false as const};
}
