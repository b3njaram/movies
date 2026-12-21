// Coalesce overlapping calls only; never cache a completed result or failed request.
export function createSingleFlight(){
  const active=new Map();
  return (key,run)=>{
    if(active.has(key))return active.get(key);
    const task=Promise.resolve().then(run);
    active.set(key,task);
    const clear=()=>{if(active.get(key)===task)active.delete(key);};
    task.then(clear,clear);
    return task;
  };
}
