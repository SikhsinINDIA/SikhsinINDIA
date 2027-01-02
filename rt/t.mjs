import {initializeTestEnvironment as I,assertSucceeds as ok,assertFails as no} from '@firebase/rules-unit-testing';import fs from 'fs'
import {doc,getDoc,setDoc,updateDoc,serverTimestamp,collection,getDocs,deleteField,query,where} from 'firebase/firestore'
const e=await I({projectId:'demo-x',firestore:{rules:fs.readFileSync('firestore.rules','utf8')}})
await e.withSecurityRulesDisabled(async c=>{for(const k of ['sehaj_path','sukhmani_sahib'])await setDoc(doc(c.firestore(),k,'r1'),{uid:'me',email_login:'a@b.c',last_track:1,last_time:0,password:'x'})})
const db=(u,t)=>u?e.authenticatedContext(u,t).firestore():e.unauthenticatedContext().firestore()
const me=db('me',{email:'a@b.c',email_verified:false}),other=db('other'),guest=db(),w=db('akhand-path-worker')
for(const k of ['sehaj_path','sukhmani_sahib']){const r=d=>doc(d,k,'r1')
 await ok(getDoc(r(me)));await ok(updateDoc(r(me),{last_track:5,last_time:60,last_video_id:'v',last_updated:serverTimestamp()}))
 await no(updateDoc(r(me),{uid:'zz'}));await no(updateDoc(r(me),{mobile:'1'}))
 for(const d of [other,guest]){await no(getDoc(r(d)));await no(updateDoc(r(d),{last_track:9}));await no(getDocs(collection(d,k)));await no(setDoc(doc(d,k,'n'),{a:1}))}
 await no(getDocs(collection(me,k)))
 await ok(getDocs(query(collection(w,k),where('email_login','==','a@b.c'))));await ok(updateDoc(r(w),{mobile_key:'1',password:deleteField()}));await ok(setDoc(doc(w,k,'n'),{uid:'q'}))}
await ok(setDoc(doc(w,'path_login_names','ab'),{uid:'me'}));await no(setDoc(doc(w,'path_login_names','ab'),{uid:'you'}));await no(getDoc(doc(me,'path_login_names','ab')))
console.log('RULES OK');await e.cleanup();process.exit(0)
