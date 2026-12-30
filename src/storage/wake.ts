// Only revision reads can time out or retry here. A sale or payment is never replayed.
export async function boundedRead<T>(read:()=>Promise<T>, timeout=8000):Promise<T> {
  let timer:ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([read(),new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>reject(new Error('Register read timed out.')),timeout);
    })]);
  } finally { clearTimeout(timer); }
}

export function reconnect(check:()=>Promise<void>, blocked:()=>boolean,
  delays=[1000,2000,5000,10000,30000]) {
  let stopped=false, attempt=0;
  let timer:ReturnType<typeof setTimeout>;
  const schedule=()=>{
    if (stopped || !blocked()) return;
    timer=setTimeout(async()=>{
      if (stopped || !blocked()) return;
      await check();
      schedule();
    },delays[Math.min(attempt++,delays.length-1)]);
  };
  schedule();
  return ()=>{stopped=true;clearTimeout(timer);};
}
