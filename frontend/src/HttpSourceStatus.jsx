import React from 'react';
import {useLocale} from './locale';
import {httpStatusMessage} from './http-playback';
export default function HttpSourceStatus({status}){
  const {t}=useLocale();
  if(!status)return null;
  return <div role="status" className="my-2 rounded-md border border-white/15 px-3 py-2 text-xs text-white/70">
    <p className="font-semibold text-white">{t(httpStatusMessage(status),{count:status.count})}</p>
    {status.legacy&&<p className="mt-1 text-amber-300">{t('Connected to a legacy StreamHub server. The new desktop provider features require the StreamHub Desktop backend.')}</p>}
  </div>;
}
