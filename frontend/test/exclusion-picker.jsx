import React from 'react';
import {createRoot} from 'react-dom/client';
import SourcePicker from '../src/SourcePicker';
import {AppContext} from '../src/context';
import {LocaleProvider} from '../src/locale';
import '../src/index.css';
const spec={type:'tv',tmdbId:12,title:'Fixture',season:1,episode:1};
createRoot(document.getElementById('root')).render(<LocaleProvider><AppContext.Provider value={{profile:{id:1,lang:'en'},notify:()=>{}}}><SourcePicker spec={spec} onPick={()=>{}} suspended/></AppContext.Provider></LocaleProvider>);
