// Android Activity PiP is separate from the retained in-app floating window.
// Native packaging must declare supportsPictureInPicture on the actual Activity.
declare const plus:any
function activity():any{
  // #ifdef APP-PLUS
  try{
    if(typeof plus==='undefined'||plus.os.name!=='Android')return null
    const version=plus.android.importClass('android.os.Build$VERSION')
    if(Number(version.SDK_INT)<26)return null
    const a=plus.android.runtimeMainActivity()
    const pm=plus.android.invoke(a,'getPackageManager')
    if(!plus.android.invoke(pm,'hasSystemFeature','android.software.picture_in_picture'))return null
    return a
  }catch{return null}
  // #endif
  return null
}
export function nativePipSupported(){return !!activity()}
export function isNativePip(){
  const a=activity()
  try{return !!a&&plus.android.invoke(a,'isInPictureInPictureMode')===true}catch{return false}
}
export async function enterNativePip():Promise<boolean>{
  const a=activity()
  if(!a)return false
  // #ifdef APP-PLUS
  return new Promise<boolean>(resolve=>{
    const timer=setTimeout(()=>resolve(false),3000)
    const finish=(ok:boolean)=>{clearTimeout(timer);resolve(ok)}
    try{
      const task=plus.android.implements('java.lang.Runnable',{run(){
        try{
          const builder=plus.android.newObject('android.app.PictureInPictureParams$Builder')
          const ratio=plus.android.newObject('android.util.Rational',9,16)
          plus.android.invoke(builder,'setAspectRatio',ratio)
          const params=plus.android.invoke(builder,'build')
          finish(plus.android.invoke(a,'enterPictureInPictureMode',params)===true)
        }catch{finish(false)}
      }})
      plus.android.invoke(a,'runOnUiThread',task)
    }catch{finish(false)}
  })
  // #endif
  return false
}
