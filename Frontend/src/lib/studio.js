import {useSyncExternalStore} from 'react'
export const defaults={wideRail:false,compactChats:false,motion:'full',performance:false,glass:'balanced',custom:false,light:'#304b82',dark:'#4263a8',focusUntil:0,actions:['search','inbox','drafts','calendar']}
let owner=null, state=defaults
const listeners=new Set()
const key=()=>owner?'compwork.studio.'+owner:null
const emit=()=>listeners.forEach(fn=>fn())
const hex=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v)
export const normalize=p=>({wideRail:p?.wideRail===true,compactChats:p?.compactChats===true,motion:['full','subtle','off'].includes(p?.motion)?p.motion:'full',performance:p?.performance===true,glass:['clear','balanced','solid'].includes(p?.glass)?p.glass:'balanced',custom:p?.custom===true,light:hex(p?.light)?p.light:defaults.light,dark:hex(p?.dark)?p.dark:defaults.dark,focusUntil:Number.isFinite(p?.focusUntil)?p.focusUntil:0,actions:Array.isArray(p?.actions)?[...new Set(p.actions.filter(a=>['search','inbox','drafts','calendar','work','people','feed','settings'].includes(a)))].slice(0,6):defaults.actions})
export function applyStudio(){
 const root=document.documentElement
 root.dataset.cwMotion=state.motion;root.dataset.cwPerformance=String(state.performance);root.dataset.cwGlass=state.glass
 root.dataset.cwCustom=String(state.custom)
 root.style.setProperty('--cw-custom-light',state.light);root.style.setProperty('--cw-custom-dark',state.dark)
}
export function studioOwner(id){
 if(owner===id)return
 owner=id;state=defaults
 try{if(key())state=normalize(JSON.parse(localStorage.getItem(key())||'null'))}catch{/* storage unavailable */}
 applyStudio();emit()
}
export function updateStudio(patch){if(!owner)return;state=normalize({...state,...patch});try{localStorage.setItem(key(),JSON.stringify(state))}catch{/* memory only */}applyStudio();emit()}
export const studioSnapshot=()=>state
export const focusActive=()=>state.focusUntil>Date.now()
const subscribe=fn=>{listeners.add(fn);return()=>listeners.delete(fn)}
export const useStudio=()=>useSyncExternalStore(subscribe,studioSnapshot)
