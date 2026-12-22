import React from 'react';
import {createRoot} from 'react-dom/client';
import Player from '../src/Player';
import {AppContext} from '../src/context';
import {LocaleProvider} from '../src/locale';
import '../src/index.css';
const spec={type:'movie',tmdbId:12,title:'Hybrid playback fixture',magnet:'magnet:?xt=urn:btih:'+'a'.repeat(40)};
const app={profile:{id:1,lang:'en',subLang:'off'},notify:()=>{},download:()=>{},setSubLang:()=>{}};
createRoot(document.getElementById('root')).render(<LocaleProvider><AppContext.Provider value={app}><Player spec={spec} onClose={()=>{}} onNext={()=>{}}/></AppContext.Provider></LocaleProvider>);
