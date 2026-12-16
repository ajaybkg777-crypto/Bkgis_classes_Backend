// Hold the original request briefly during process initialization; never replay it.
export function createStartupGate({timeoutMs=15000,maxPending=100}={}){
 let opened=false;const pending=new Set();
 function open(){opened=true;for(const finish of [...pending])finish(true);}
 function wait(signal){
  if(signal?.aborted)return Promise.resolve(false);
  if(opened)return Promise.resolve(true);
  if(pending.size>=maxPending)return Promise.resolve(false);
  return new Promise(resolve=>{
   const finish=ready=>{clearTimeout(timer);signal?.removeEventListener('abort',aborted);pending.delete(finish);resolve(ready);};
   const aborted=()=>finish(false);
   const timer=setTimeout(()=>finish(false),timeoutMs);
   pending.add(finish);signal?.addEventListener('abort',aborted,{once:true});
  });
 }
 return {open,wait};
}
